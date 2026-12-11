import type { FutsalMatch, StandingGroup } from "@/lib/futsal/standings";

/** Satu kotak di bagan bracket layar publik: `team` terisi bila tim sudah pasti, selain itu `text` memuat teks penanda (mis. "1st Place Group A (TBA)"). */
export type BracketBox = { text: string; team: string | null };

/**
 * Isi bagan bracket layar futsal. Letak mengikuti desain: semifinal kiri (Juara A vs Runner-up B), semifinal kanan (Juara B vs Runner-up A), final di tengah, juara 3 di bawah.
 * Home/Away mengikuti peran tim di pertandingan (final: Home = pemenang semifinal 1, Away = pemenang semifinal 2; juara 3: Home = kalah semifinal 2, Away = kalah semifinal 1),
 * sama dengan `admin_futsal_generate_knockout`.
 */
export type BracketView = {
  semi1: [BracketBox, BracketBox];
  semi2: [BracketBox, BracketBox];
  finalAway: BracketBox;
  finalHome: BracketBox;
  thirdHome: BracketBox;
  thirdAway: BracketBox;
};

const known = (team: string): BracketBox => ({ text: team, team });
const tba = (text: string): BracketBox => ({ text, team: null });

/** Pemenang/kalah pertandingan selesai (nama tim); null bila belum selesai atau seri (babak gugur tidak boleh seri). */
function outcome(m: FutsalMatch | undefined, side: "winner" | "loser"): string | null {
  if (!m || m.status !== "finished" || m.goalsA === m.goalsB) return null;
  const aWins = m.goalsA > m.goalsB;
  return (side === "winner") === aWins ? m.teamA.name : m.teamB.name;
}

/** Peringkat `rank` (1-based) sebuah grup, hanya bila semua pertandingan grupnya sudah selesai; selain itu null. */
function finalRank(grp: string, rank: number, groups: StandingGroup[], matches: FutsalMatch[]): string | null {
  const own = matches.filter((m) => m.phase === "group" && m.grp === grp);
  if (own.length === 0 || own.some((m) => m.status !== "finished")) return null;
  return groups.find((g) => g.grp === grp)?.rows.find((r) => r.rank === rank)?.name ?? null;
}

export function buildBracket(matches: readonly FutsalMatch[], groups: StandingGroup[]): BracketView {
  const all = [...matches];
  const semis = all
    .filter((m) => m.phase === "semifinal")
    .sort((a, b) => (a.matchNo ?? Infinity) - (b.matchNo ?? Infinity));
  const [s1, s2] = semis;
  const fin = all.find((m) => m.phase === "final");
  const third = all.find((m) => m.phase === "third");

  const seed = (grp: string, rank: number): BracketBox => {
    const name = finalRank(grp, rank, groups, all);
    return name ? known(name) : tba(`${rank === 1 ? "1st" : "2nd"} Place Group ${grp} (TBA)`);
  };
  const side = (m: FutsalMatch | undefined, which: "a" | "b", fallback: BracketBox): BracketBox =>
    m ? known(which === "a" ? m.teamA.name : m.teamB.name) : fallback;
  const fromOutcome = (name: string | null, placeholder: string): BracketBox => (name ? known(name) : tba(placeholder));

  return {
    semi1: [side(s1, "a", seed("A", 1)), side(s1, "b", seed("B", 2))],
    semi2: [side(s2, "a", seed("B", 1)), side(s2, "b", seed("A", 2))],
    finalHome: fin ? known(fin.teamA.name) : fromOutcome(outcome(s1, "winner"), "TBA Finals (H)"),
    finalAway: fin ? known(fin.teamB.name) : fromOutcome(outcome(s2, "winner"), "TBA Finals (A)"),
    thirdHome: third ? known(third.teamA.name) : fromOutcome(outcome(s2, "loser"), "3rd Place (H)"),
    thirdAway: third ? known(third.teamB.name) : fromOutcome(outcome(s1, "loser"), "3rd Place (A)"),
  };
}
