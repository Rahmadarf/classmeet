import { describe, expect, it } from "vitest";
import { addCardSchema, coinOrderSchema, createMatchSchema, finishMatchSchema, goalSchema, importScheduleSchema, removeCardSchema } from "./futsal";

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b1";

describe("createMatchSchema", () => {
  it("menerima dua tim berbeda dengan label dan jam opsional", () => {
    expect(createMatchSchema.safeParse({ teamA: A, teamB: B }).success).toBe(true);
    expect(createMatchSchema.safeParse({ teamA: A, teamB: B, label: "Grup A", kickoffAt: "2026-12-05T08:00:00+07:00" }).success).toBe(true);
    expect(createMatchSchema.safeParse({ teamA: A, teamB: B, label: null, kickoffAt: null }).success).toBe(true);
  });
  it("menolak tim sama, bukan uuid, label terlalu panjang, dan jam bukan ISO", () => {
    expect(createMatchSchema.safeParse({ teamA: A, teamB: A }).success).toBe(false);
    expect(createMatchSchema.safeParse({ teamA: "x", teamB: B }).success).toBe(false);
    expect(createMatchSchema.safeParse({ teamA: A, teamB: B, label: "x".repeat(41) }).success).toBe(false);
    expect(createMatchSchema.safeParse({ teamA: A, teamB: B, kickoffAt: "besok pagi" }).success).toBe(false);
  });
});

describe("goalSchema", () => {
  it("hanya sisi a/b dan delta +1/-1", () => {
    expect(goalSchema.safeParse({ matchId: A, side: "a", delta: 1 }).success).toBe(true);
    expect(goalSchema.safeParse({ matchId: A, side: "b", delta: -1 }).success).toBe(true);
    expect(goalSchema.safeParse({ matchId: A, side: "c", delta: 1 }).success).toBe(false);
    expect(goalSchema.safeParse({ matchId: A, side: "a", delta: 2 }).success).toBe(false);
    expect(goalSchema.safeParse({ matchId: A, side: "a", delta: 0 }).success).toBe(false);
  });
});

describe("finishMatchSchema, addCardSchema, removeCardSchema", () => {
  it("hasil hanya a, draw, atau b", () => {
    for (const result of ["a", "draw", "b"]) expect(finishMatchSchema.safeParse({ matchId: A, result }).success).toBe(true);
    expect(finishMatchSchema.safeParse({ matchId: A, result: "menang" }).success).toBe(false);
  });
  it("kartu: pemain bilangan bulat positif, jenis kuning/merah", () => {
    expect(addCardSchema.safeParse({ matchId: A, memberId: 7, kind: "red" }).success).toBe(true);
    expect(addCardSchema.safeParse({ matchId: A, memberId: 0, kind: "red" }).success).toBe(false);
    expect(addCardSchema.safeParse({ matchId: A, memberId: 1.5, kind: "yellow" }).success).toBe(false);
    expect(addCardSchema.safeParse({ matchId: A, memberId: 7, kind: "biru" }).success).toBe(false);
    expect(removeCardSchema.safeParse({ cardId: 3 }).success).toBe(true);
    expect(removeCardSchema.safeParse({ cardId: -3 }).success).toBe(false);
  });
});

describe("fase grup: buat pertandingan, WO, impor, koin", () => {
  it("createMatchSchema menerima tahap, grup, nomor, dan jam", () => {
    expect(createMatchSchema.safeParse({ teamA: A, teamB: B, phase: "group", grp: "A", matchNo: 3, slot: "06.54 - 07.06" }).success).toBe(true);
    expect(createMatchSchema.safeParse({ teamA: A, teamB: B, phase: "semifinal", label: "Semifinal 1" }).success).toBe(true);
    expect(createMatchSchema.safeParse({ teamA: A, teamB: B, phase: "liga" }).success).toBe(false);
    expect(createMatchSchema.safeParse({ teamA: A, teamB: B, grp: "a" }).success).toBe(false);
    expect(createMatchSchema.safeParse({ teamA: A, teamB: B, matchNo: 0 }).success).toBe(false);
  });
  it("finishMatchSchema: wo opsional a/b/null", () => {
    expect(finishMatchSchema.safeParse({ matchId: A, result: "b", wo: "a" }).success).toBe(true);
    expect(finishMatchSchema.safeParse({ matchId: A, result: "b", wo: null }).success).toBe(true);
    expect(finishMatchSchema.safeParse({ matchId: A, result: "b", wo: "draw" }).success).toBe(false);
  });
  it("importScheduleSchema: 1 sampai 200 baris, nama tidak kosong", () => {
    const row = { no: 1, slot: "06.30 - 06.42", stage: "Grup A", home: "Asli Lawu", away: "Air Panas" };
    expect(importScheduleSchema.safeParse({ rows: [row] }).success).toBe(true);
    expect(importScheduleSchema.safeParse({ rows: [] }).success).toBe(false);
    expect(importScheduleSchema.safeParse({ rows: [{ ...row, home: "" }] }).success).toBe(false);
    expect(importScheduleSchema.safeParse({ rows: Array.from({ length: 201 }, (_, i) => ({ ...row, no: i + 1 })) }).success).toBe(false);
  });
  it("coinOrderSchema: 1..20 atau null", () => {
    expect(coinOrderSchema.safeParse({ teamId: A, order: 1 }).success).toBe(true);
    expect(coinOrderSchema.safeParse({ teamId: A, order: null }).success).toBe(true);
    expect(coinOrderSchema.safeParse({ teamId: A, order: 0 }).success).toBe(false);
    expect(coinOrderSchema.safeParse({ teamId: A, order: 21 }).success).toBe(false);
  });
});
