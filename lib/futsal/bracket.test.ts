import { describe, expect, it } from "vitest";
import { buildBracket } from "./bracket";
import type { FutsalMatch, MatchPhase, StandingGroup } from "./standings";

let n = 0;
const match = (p: Partial<FutsalMatch> & { a: string; b: string; phase: MatchPhase }): FutsalMatch => ({
  id: `m${++n}`,
  label: null,
  status: "finished",
  phase: p.phase,
  grp: p.grp ?? null,
  matchNo: p.matchNo ?? null,
  slot: null,
  woSide: null,
  suspended: [],
  teamA: { id: p.a, name: p.a },
  teamB: { id: p.b, name: p.b },
  goalsA: p.goalsA ?? 0,
  goalsB: p.goalsB ?? 0,
  kickoffAt: null,
  startedAt: null,
  finishedAt: null,
  cards: [],
  ...(p.status ? { status: p.status } : {}),
});

const rows = (names: string[], grp: string): StandingGroup => ({
  grp,
  rows: names.map((name, i) => ({
    teamId: name, name, grp, coinOrder: null, played: 1, won: 0, drawn: 0, lost: 0, wo: 0, gf: 0, ga: 0, gd: 0, points: 0, yellow: 0, red: 0, fairPlay: 0, rank: i + 1,
  })),
});

const groups = [rows(["A1", "A2", "A3"], "A"), rows(["B1", "B2", "B3"], "B")];

describe("buildBracket", () => {
  it("tanpa pertandingan: semua kotak berisi teks penanda (TBA)", () => {
    const b = buildBracket([], groups);
    expect(b.semi1[0]).toEqual({ text: "1st Place Group A (TBA)", team: null });
    expect(b.semi1[1].text).toBe("2nd Place Group B (TBA)");
    expect(b.semi2[0].text).toBe("1st Place Group B (TBA)");
    expect(b.semi2[1].text).toBe("2nd Place Group A (TBA)");
    expect(b.finalAway.text).toBe("TBA Finals (A)");
    expect(b.finalHome.text).toBe("TBA Finals (H)");
    expect(b.thirdHome.text).toBe("3rd Place (H)");
    expect(b.thirdAway.text).toBe("3rd Place (A)");
  });

  it("grup belum selesai: tetap TBA; grup selesai: nama tim peringkat 1 dan 2", () => {
    const ongoing = [match({ phase: "group", grp: "A", a: "A1", b: "A2", status: "live" })];
    expect(buildBracket(ongoing, groups).semi1[0].team).toBeNull();
    const done = [
      match({ phase: "group", grp: "A", a: "A1", b: "A2", goalsA: 1 }),
      match({ phase: "group", grp: "B", a: "B1", b: "B2", goalsA: 1 }),
    ];
    const b = buildBracket(done, groups);
    expect(b.semi1[0]).toEqual({ text: "A1", team: "A1" });
    expect(b.semi1[1].team).toBe("B2");
    expect(b.semi2[0].team).toBe("B1");
    expect(b.semi2[1].team).toBe("A2");
  });

  it("semifinal dibuat: kotak memakai tim di pertandingan; final/juara 3 menunggu hasil", () => {
    const semis = [
      match({ phase: "semifinal", matchNo: 22, a: "B1", b: "A2", status: "scheduled" }),
      match({ phase: "semifinal", matchNo: 21, a: "A1", b: "B2", status: "scheduled" }),
    ];
    const b = buildBracket(semis, groups);
    expect(b.semi1[0].team).toBe("A1");
    expect(b.semi2[0].team).toBe("B1");
    expect(b.finalHome.team).toBeNull();
  });

  it("semifinal selesai: pemenang ke final (SF1 = Home, SF2 = Away), kalah ke juara 3 (SF2 = Home, SF1 = Away)", () => {
    const semis = [
      match({ phase: "semifinal", matchNo: 21, a: "A1", b: "B2", goalsA: 2, goalsB: 1 }),
      match({ phase: "semifinal", matchNo: 22, a: "B1", b: "A2", goalsA: 0, goalsB: 3 }),
    ];
    const b = buildBracket(semis, groups);
    expect(b.finalHome.team).toBe("A1");
    expect(b.finalAway.team).toBe("A2");
    expect(b.thirdHome.team).toBe("B1");
    expect(b.thirdAway.team).toBe("B2");
  });

  it("final dan juara 3 sudah dibuat: memakai tim di pertandingannya", () => {
    const ms = [
      match({ phase: "final", a: "X", b: "Y", status: "scheduled" }),
      match({ phase: "third", a: "P", b: "Q", status: "scheduled" }),
    ];
    const b = buildBracket(ms, groups);
    expect(b.finalHome.team).toBe("X");
    expect(b.finalAway.team).toBe("Y");
    expect(b.thirdHome.team).toBe("P");
    expect(b.thirdAway.team).toBe("Q");
  });
});
