import { rankGroups, type FutsalBoard, type FutsalMatch, type StandingRow } from "./standings";

/** Data contoh papan futsal untuk pratinjau tata letak /dev/pic-futsal (hanya pengembangan). */
export function buildFutsalPreview(): FutsalBoard {
  const t = (id: string, name: string) => ({ id, name });
  const live: FutsalMatch = {
    id: "m1",
    label: "Grup B",
    status: "live",
    phase: "group",
    grp: "B",
    matchNo: 6,
    slot: "07.30 - 07.42",
    woSide: null,
    suspended: [],
    teamA: t("a", "Angkatan Bersenjata RI"),
    teamB: t("b", "Parade Sepur"),
    goalsA: 2,
    goalsB: 1,
    kickoffAt: null,
    startedAt: null,
    finishedAt: null,
    cards: [
      { id: 1, teamId: "a", memberId: 1, player: "Faiz Maulana Rafif", kind: "yellow", secondYellow: false },
      { id: 2, teamId: "b", memberId: 2, player: "Abiyyu Wishal", kind: "red", secondYellow: true },
    ],
  };
  const next: FutsalMatch = {
    id: "m2",
    label: "Grup B",
    status: "scheduled",
    phase: "group",
    grp: "B",
    matchNo: 8,
    slot: "07.54 - 08.06",
    woSide: null,
    suspended: [{ memberId: 2, player: "Abiyyu Wishal", teamId: "d" }],
    teamA: t("c", "Air Panas"),
    teamB: t("d", "Asli Lawu"),
    goalsA: 0,
    goalsB: 0,
    kickoffAt: null,
    startedAt: null,
    finishedAt: null,
    cards: [],
  };
  const row = (teamId: string, name: string, p: Partial<StandingRow>): StandingRow => ({
    teamId,
    name,
    grp: "B",
    coinOrder: null,
    played: 2,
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
  return {
    matches: [live, next],
    groups: rankGroups([
      row("c", "Air Panas", { won: 2, gf: 4, ga: 1, gd: 3, points: 6 }),
      row("d", "Asli Lawu", { drawn: 1, lost: 1, gf: 2, ga: 3, gd: -1, points: 1, red: 1, fairPlay: 1 }),
      row("a", "Angkatan Bersenjata RI", { won: 1, lost: 1, gf: 3, ga: 2, gd: 1, points: 3, yellow: 1, fairPlay: 1 }),
      row("b", "Parade Sepur", { drawn: 1, lost: 1, gf: 1, ga: 3, gd: -2, points: 1 }),
    ]),
    cards: [],
  };
}
