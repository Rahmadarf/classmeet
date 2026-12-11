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

/**
 * Data contoh layar publik /dev/display-futsal (hanya pengembangan): dua grup lima tim (nama dari desain Figma).
 * `stage`: "kosong" (tanpa pertandingan), "grup" (bawaan, sebagian selesai + satu live), "semifinal" (grup selesai, semifinal dibuat), "final" (semifinal selesai, final dan juara 3 dibuat).
 */
export function buildFutsalDisplayPreview(stage: "kosong" | "grup" | "semifinal" | "final" = "grup"): FutsalBoard {
  const A = ["Triple Z", "King RX", "Parade Sepur", "Djenggot", "Angkatan B. R."];
  const B = ["Arabika", "Matahari Pagi", "Asli Lawu", "Air Panas", "Plukat Alligator"];
  const t = (name: string) => ({ id: name, name });
  let n = 0;
  const mk = (p: Partial<FutsalMatch> & Pick<FutsalMatch, "teamA" | "teamB" | "phase">): FutsalMatch => ({
    id: `p${++n}`,
    label: null,
    status: "finished",
    grp: null,
    matchNo: n,
    slot: "08.00 - 08.12",
    woSide: null,
    suspended: [],
    goalsA: 0,
    goalsB: 0,
    kickoffAt: null,
    startedAt: null,
    finishedAt: null,
    cards: [],
    ...p,
  });
  const empty = (name: string, grp: string): StandingRow => ({
    teamId: name, name, grp, coinOrder: null, played: 0, won: 0, drawn: 0, lost: 0, wo: 0, gf: 0, ga: 0, gd: 0, points: 0, yellow: 0, red: 0, fairPlay: 0,
  });
  if (stage === "kosong") {
    return { matches: [], groups: rankGroups([...A.map((x) => empty(x, "A")), ...B.map((x) => empty(x, "B"))]), cards: [] };
  }
  const matches: FutsalMatch[] = [];
  const rows = new Map<string, StandingRow>([...A.map((x) => empty(x, "A")), ...B.map((x) => empty(x, "B"))].map((r) => [r.name, r]));
  // Round-robin grup: semua selesai (skor selisih supaya urutan jelas); pada stage "grup" dua pertandingan terakhir dibuat live/terjadwal.
  for (const [names, grp] of [[A, "A"], [B, "B"]] as const) {
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const ga = (names.length - i) % 4, gb = (j * 2) % 3;
        matches.push(mk({ phase: "group", grp, teamA: t(names[i]), teamB: t(names[j]), goalsA: ga, goalsB: gb }));
      }
    }
  }
  const total = matches.length;
  if (stage === "grup") {
    matches[total - 1] = { ...matches[total - 1], status: "live", goalsA: 2, goalsB: 1, slot: null, cards: [{ id: 1, teamId: matches[total - 1].teamA.id, memberId: 1, player: "Pemain Contoh", kind: "yellow", secondYellow: false }] };
    matches[total - 2] = { ...matches[total - 2], status: "scheduled", goalsA: 0, goalsB: 0 };
    matches[total - 3] = { ...matches[total - 3], status: "scheduled", goalsA: 0, goalsB: 0 };
  }
  for (const m of matches) {
    if (m.status !== "finished") continue;
    const a = rows.get(m.teamA.name)!, b = rows.get(m.teamB.name)!;
    a.played++; b.played++; a.gf += m.goalsA; a.ga += m.goalsB; b.gf += m.goalsB; b.ga += m.goalsA;
    if (m.goalsA > m.goalsB) { a.won++; b.lost++; a.points += 3; }
    else if (m.goalsA < m.goalsB) { b.won++; a.lost++; b.points += 3; }
    else { a.drawn++; b.drawn++; a.points++; b.points++; }
    a.gd = a.gf - a.ga; b.gd = b.gf - b.ga;
  }
  const groups = rankGroups([...rows.values()]);
  const top = (g: string, rank: number) => groups.find((x) => x.grp === g)!.rows[rank - 1].name;
  const ko: FutsalMatch[] = [];
  if (stage !== "grup") {
    ko.push(
      mk({ phase: "semifinal", matchNo: 21, teamA: t(top("A", 1)), teamB: t(top("B", 2)), status: stage === "final" ? "finished" : "scheduled", goalsA: stage === "final" ? 2 : 0, goalsB: stage === "final" ? 1 : 0 }),
      mk({ phase: "semifinal", matchNo: 22, teamA: t(top("B", 1)), teamB: t(top("A", 2)), status: stage === "final" ? "finished" : "scheduled", goalsA: stage === "final" ? 0 : 0, goalsB: stage === "final" ? 3 : 0 }),
    );
  }
  if (stage === "final") {
    ko.push(
      mk({ phase: "final", matchNo: 23, teamA: t(top("A", 1)), teamB: t(top("A", 2)), status: "scheduled" }),
      mk({ phase: "third", matchNo: 24, teamA: t(top("B", 1)), teamB: t(top("B", 2)), status: "scheduled" }),
    );
  }
  return { matches: [...matches.reverse(), ...ko].reverse(), groups, cards: [] };
}
