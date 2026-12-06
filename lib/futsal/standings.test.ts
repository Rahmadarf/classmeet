import { describe, expect, it } from "vitest";
import {
  coinTossGroups,
  fairPlay,
  groupTitle,
  mapMatches,
  mapPlayerCards,
  mapRoster,
  mapStandings,
  mapTeamOptions,
  matchTitle,
  pointsFor,
  qualifiers,
  rankGroups,
  rankStandings,
  resultFromScore,
  type StandingRow,
} from "./standings";

const row = (name: string, p: Partial<StandingRow> = {}): StandingRow => ({
  teamId: `id-${name}`,
  name,
  grp: null,
  coinOrder: null,
  played: 1,
  won: 0,
  drawn: 0,
  lost: 0,
  wo: 0,
  gf: 0,
  ga: 0,
  gd: 0,
  points: 0,
  yellow: 0,
  red: 0,
  fairPlay: 0,
  ...p,
});

describe("resultFromScore dan pointsFor", () => {
  it("menurunkan hasil dari skor", () => {
    expect(resultFromScore(3, 1)).toBe("a");
    expect(resultFromScore(0, 2)).toBe("b");
    expect(resultFromScore(2, 2)).toBe("draw");
    expect(resultFromScore(0, 0)).toBe("draw");
  });
  it("menang 3, seri 1, kalah 0", () => {
    expect(pointsFor("a", "a")).toBe(3);
    expect(pointsFor("a", "b")).toBe(0);
    expect(pointsFor("b", "b")).toBe(3);
    expect(pointsFor("draw", "a")).toBe(1);
    expect(pointsFor("draw", "b")).toBe(1);
  });
});

describe("fairPlay", () => {
  it("tiap kartu dihitung 1 (merah juga 1): kolom Kartu = jumlah kartu", () => {
    expect(fairPlay(0, 0)).toBe(0);
    expect(fairPlay(2, 0)).toBe(2);
    expect(fairPlay(1, 1)).toBe(2);
    expect(fairPlay(0, 1)).toBe(1);
  });
});

describe("rankStandings", () => {
  it("poin lebih tinggi di atas", () => {
    const r = rankStandings([row("B", { points: 3 }), row("A", { points: 6 }), row("C", { points: 1 })]);
    expect(r.map((x) => x.name)).toEqual(["A", "B", "C"]);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3]);
  });
  it("poin sama: selisih gol (gol masuk - gol kemasukan) menentukan, bukan jumlah gol masuk", () => {
    const r = rankStandings([
      row("Produktif", { points: 4, gf: 7, ga: 6, gd: 1 }),
      row("Rapat", { points: 4, gf: 3, ga: 0, gd: 3 }),
    ]);
    expect(r.map((x) => x.name)).toEqual(["Rapat", "Produktif"]);
  });
  it("poin dan selisih gol sama: kartu lebih sedikit (fair play) di atas", () => {
    const r = rankStandings([
      row("Kasar", { points: 3, gd: 2, yellow: 1, red: 1, fairPlay: 4 }),
      row("Sopan", { points: 3, gd: 2, yellow: 1, fairPlay: 1 }),
    ]);
    expect(r.map((x) => x.name)).toEqual(["Sopan", "Kasar"]);
    expect(r.map((x) => x.rank)).toEqual([1, 2]);
  });
  it("sama persis: berbagi peringkat (1, 2, 2, 4) dan urut nama", () => {
    const r = rankStandings([
      row("D", { points: 0 }),
      row("C", { points: 3, gd: 2 }),
      row("B", { points: 3, gd: 2 }),
      row("A", { points: 6, gd: 4 }),
    ]);
    expect(r.map((x) => x.name)).toEqual(["A", "B", "C", "D"]);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 2, 4]);
  });
  it("sama persis: urutan lempar koin menentukan, kecil dahulu, kosong terakhir", () => {
    const r = rankStandings([row("Z", { points: 3, gd: 2, coinOrder: null }), row("B", { points: 3, gd: 2, coinOrder: 2 }), row("A", { points: 3, gd: 2, coinOrder: 1 })]);
    expect(r.map((x) => x.name)).toEqual(["A", "B", "Z"]);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3]);
  });
  it("tidak mengubah array masukan dan menerima daftar kosong", () => {
    const input = [row("B", { points: 1 }), row("A", { points: 2 })];
    rankStandings(input);
    expect(input.map((x) => x.name)).toEqual(["B", "A"]);
    expect(rankStandings([])).toEqual([]);
  });
});

describe("pemetaan jsonb", () => {
  it("mapMatches memetakan pertandingan dan kartu, dan melewati baris rusak", () => {
    const m = mapMatches([
      {
        id: "m1",
        label: "Grup A",
        status: "live",
        team_a: { id: "a", name: "Tim A" },
        team_b: { id: "b", name: "Tim B" },
        goals_a: 2,
        goals_b: 1,
        kickoff_at: null,
        started_at: "2026-12-05T01:00:00Z",
        finished_at: null,
        cards: [
          { id: 1, team_id: "a", member_id: 10, player: "Budi", kind: "red", created_at: "x" },
          { id: 2, member_id: 11 },
        ],
      },
      { id: "rusak", team_a: { id: "a", name: "A" } },
      "bukan objek",
    ]);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ id: "m1", label: "Grup A", status: "live", goalsA: 2, goalsB: 1 });
    expect(m[0].teamB).toEqual({ id: "b", name: "Tim B" });
    expect(m[0].cards).toEqual([{ id: 1, teamId: "a", memberId: 10, player: "Budi", kind: "red", secondYellow: false }]);
  });
  it("mapMatches: status tak dikenal menjadi scheduled; bukan array menjadi kosong", () => {
    const base = { id: "m", team_a: { id: "a", name: "A" }, team_b: { id: "b", name: "B" } };
    expect(mapMatches([{ ...base, status: "ngawur" }])[0].status).toBe("scheduled");
    expect(mapMatches(null)).toEqual([]);
    expect(mapMatches({} as never)).toEqual([]);
  });
  it("mapStandings menghitung fair play dari kartu", () => {
    const [r] = mapStandings([
      { team_id: "a", name: "A", played: 2, won: 1, drawn: 1, lost: 0, gf: 5, ga: 3, gd: 2, points: 4, yellow: 2, red: 1 },
      { name: "tanpa id" },
    ]);
    expect(r).toMatchObject({ teamId: "a", points: 4, gd: 2, yellow: 2, red: 1, fairPlay: 3 });
  });
  it("mapPlayerCards dan mapRoster", () => {
    expect(mapPlayerCards([{ member_id: 3, player: "Sari", team_id: "a", team_name: "Tim A", yellow: 1, red: 0 }])).toEqual([
      { memberId: 3, player: "Sari", teamId: "a", teamName: "Tim A", yellow: 1, red: 0 },
    ]);
    expect(mapRoster([{ id: 1, name: "Kapten", is_captain: true }, { id: 2, name: "Biasa" }, { id: 3 }])).toEqual([
      { id: 1, name: "Kapten", isCaptain: true, suspended: false, yellows: 0 },
      { id: 2, name: "Biasa", isCaptain: false, suspended: false, yellows: 0 },
    ]);
  });
});

describe("rankGroups dan bantuan klasemen grup", () => {
  it("memisahkan per grup menurut huruf, tim tanpa grup di tabel terakhir, tiap grup berperingkat sendiri", () => {
    const groups = rankGroups([
      row("B1", { grp: "B", points: 3 }),
      row("A1", { grp: "A", points: 1 }),
      row("A2", { grp: "A", points: 4 }),
      row("Lepas", { grp: null, points: 9 }),
      row("B2", { grp: "B", points: 0 }),
    ]);
    expect(groups.map((g) => g.grp)).toEqual(["A", "B", null]);
    expect(groups[0].rows.map((r) => [r.name, r.rank])).toEqual([["A2", 1], ["A1", 2]]);
    expect(groups[1].rows.map((r) => r.name)).toEqual(["B1", "B2"]);
  });
  it("judul grup", () => {
    expect(groupTitle("A")).toBe("Klasemen Grup A");
    expect(groupTitle(null)).toBe("Klasemen");
  });
  it("coinTossGroups menemukan tim yang sama persis pada poin, selisih gol, dan fair play", () => {
    const ranked = rankStandings([row("A", { points: 3, gd: 2 }), row("B", { points: 3, gd: 2 }), row("C", { points: 3, gd: 1 })]);
    expect(coinTossGroups(ranked).map((g) => g.map((r) => r.name))).toEqual([["A", "B"]]);
    expect(coinTossGroups(rankStandings([row("A", { points: 1 }), row("B", { points: 2 })]))).toEqual([]);
  });
  it("matchTitle: label dahulu, lalu grup, lalu nama tahap", () => {
    expect(matchTitle({ label: "Semifinal 1", phase: "semifinal", grp: null })).toBe("Semifinal 1");
    expect(matchTitle({ label: null, phase: "group", grp: "A" })).toBe("Grup A");
    expect(matchTitle({ label: null, phase: "group", grp: null })).toBe("Pertandingan");
    expect(matchTitle({ label: null, phase: "third", grp: null })).toBe("Perebutan Juara 3");
    expect(matchTitle({ label: null, phase: "final", grp: null })).toBe("Final");
  });
  it("mapMatches memuat tahap, grup, nomor, jam, dan WO", () => {
    const [m] = mapMatches([
      { id: "m", status: "finished", phase: "group", grp: "B", match_no: 7, slot: "07.54 - 08.06", wo_side: "a", team_a: { id: "a", name: "A" }, team_b: { id: "b", name: "B" } },
    ]);
    expect(m).toMatchObject({ phase: "group", grp: "B", matchNo: 7, slot: "07.54 - 08.06", woSide: "a" });
    const [d] = mapMatches([{ id: "m", phase: "aneh", wo_side: "x", team_a: { id: "a", name: "A" }, team_b: { id: "b", name: "B" } }]);
    expect(d).toMatchObject({ phase: "group", grp: null, matchNo: null, woSide: null });
  });
  it("mapStandings memuat WO, grup, dan urutan koin", () => {
    const [r] = mapStandings([{ team_id: "a", name: "A", grp: "A", coin_order: 2, played: 3, won: 1, drawn: 0, lost: 1, wo: 1, gf: 4, ga: 5, gd: -1, points: 2, yellow: 0, red: 0 }]);
    expect(r).toMatchObject({ grp: "A", coinOrder: 2, wo: 1, points: 2 });
  });
  it("mapMatches memuat penanda kuning kedua dan pemain skorsing; mapRoster memuat skorsing dan jumlah kuning", () => {
    const [m] = mapMatches([
      {
        id: "m",
        team_a: { id: "a", name: "A" },
        team_b: { id: "b", name: "B" },
        cards: [{ id: 1, team_id: "a", member_id: 4, player: "Dua Kuning", kind: "red", second_yellow: true }],
        suspended: [{ member_id: 9, player: "Skorsing", team_id: "b" }, { player: "tanpa tim" }],
      },
    ]);
    expect(m.cards[0]).toMatchObject({ kind: "red", secondYellow: true });
    expect(m.suspended).toEqual([{ memberId: 9, player: "Skorsing", teamId: "b" }]);
    expect(mapMatches([{ id: "m", team_a: { id: "a", name: "A" }, team_b: { id: "b", name: "B" } }])[0].suspended).toEqual([]);
    expect(mapRoster([{ id: 1, name: "Budi", suspended: true, yellows: 1 }, { id: 2, name: "Sari" }])).toEqual([
      { id: 1, name: "Budi", isCaptain: false, suspended: true, yellows: 1 },
      { id: 2, name: "Sari", isCaptain: false, suspended: false, yellows: 0 },
    ]);
  });
});

describe("mapTeamOptions", () => {
  it("memetakan tim + grup, urut nama (angka dihargai), dan melewati baris rusak", () => {
    expect(mapTeamOptions([{ id: "b", name: "Tim 10", grp: null }, { id: "a", name: "Tim 2", grp: "A" }, { name: "tanpa id" }, "x"])).toEqual([
      { id: "a", name: "Tim 2", grp: "A" },
      { id: "b", name: "Tim 10", grp: null },
    ]);
    expect(mapTeamOptions(null)).toEqual([]);
  });
});

describe("qualifiers", () => {
  it("posisi 1 dan 2 lolos setelah ada pertandingan selesai; sebelumnya tidak ada penanda", () => {
    const rows = rankStandings([row("A", { points: 6 }), row("B", { points: 4 }), row("C", { points: 1 })]);
    expect(qualifiers(rows)).toEqual(["first", "second", null]);
    const fresh = rankStandings([row("A", { played: 0 }), row("B", { played: 0 })]);
    expect(qualifiers(fresh)).toEqual([null, null]);
    expect(qualifiers([])).toEqual([]);
  });
});
