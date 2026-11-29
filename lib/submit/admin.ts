import { CONTEST_KEYS, CONTESTS, type ContestKey } from "./view";

/** Satu baris tabel admin: satu tim untuk satu lomba. `url` null = belum mengirim. */
export type SubmissionRow = {
  teamId: string;
  teamName: string;
  url: string | null;
  /** null di sini bisa berarti belum mengirim atau kiriman lama tanpa judul (cek `url`). */
  title: string | null;
  description: string | null;
  submitCount: number;
  firstSubmittedAt: string | null;
  updatedAt: string | null;
};

export type ContestBoard = {
  contest: ContestKey;
  isOpen: boolean;
  /** Jumlah tim yang sudah mengirim. */
  sent: number;
  rows: SubmissionRow[];
};

/** Satu baris tabel admin: satu tim dengan kiriman kedua lomba. Entri null = belum mengirim di lomba itu. */
export type TeamSubmissions = {
  teamId: string;
  teamName: string;
  entries: Record<ContestKey, SubmissionRow | null>;
  /** Kiriman terakhir di antara kedua lomba; null bila belum mengirim sama sekali. */
  lastUpdatedAt: string | null;
};

export type SubmissionsPage = {
  totalTeams: number;
  /** Per lomba: saklar, hitungan, dan baris untuk CSV (semua tim). */
  contests: ContestBoard[];
  /** Satu baris per tim (tabel tunggal): yang sudah mengirim dulu (terbaru di atas), lalu yang belum menurut nama. */
  teams: TeamSubmissions[];
};

type RawTeam = { id: string; name: string };
type RawGate = { contest: string; is_open: boolean };
type RawSubmission = {
  team_id: string;
  contest: string;
  url: string;
  title: string | null;
  description: string | null;
  submit_count: number;
  first_submitted_at: string;
  updated_at: string;
};

/**
 * Gabungkan tim, saklar, dan kiriman menjadi papan per lomba. Semua tim tampil (yang belum mengirim ditandai url null).
 * Urutan: yang sudah mengirim dulu (terbaru di atas), lalu yang belum menurut nama.
 */
export function buildSubmissionsPage(
  teams: RawTeam[],
  gates: RawGate[],
  submissions: RawSubmission[],
): SubmissionsPage {
  const open = new Map(gates.map((g) => [g.contest, g.is_open]));
  const contests = CONTEST_KEYS.map((contest) => {
    const mine = new Map(submissions.filter((s) => s.contest === contest).map((s) => [s.team_id, s]));
    const rows = teams.map((t): SubmissionRow => {
      const s = mine.get(t.id);
      return {
        teamId: t.id,
        teamName: t.name,
        url: s?.url ?? null,
        title: s?.title ?? null,
        description: s?.description ?? null,
        submitCount: s?.submit_count ?? 0,
        firstSubmittedAt: s?.first_submitted_at ?? null,
        updatedAt: s?.updated_at ?? null,
      };
    });
    rows.sort((a, b) => {
      if (a.updatedAt && b.updatedAt) return b.updatedAt.localeCompare(a.updatedAt);
      if (a.updatedAt) return -1;
      if (b.updatedAt) return 1;
      return a.teamName.localeCompare(b.teamName, "id");
    });
    return {
      contest,
      isOpen: open.get(contest) ?? false,
      sent: rows.filter((r) => r.url !== null).length,
      rows,
    };
  });

  const byTeam = new Map<string, Partial<Record<ContestKey, SubmissionRow>>>();
  for (const board of contests)
    for (const r of board.rows) {
      if (r.url === null) continue;
      byTeam.set(r.teamId, { ...byTeam.get(r.teamId), [board.contest]: r });
    }
  const rows = teams.map((t): TeamSubmissions => {
    const mine = byTeam.get(t.id) ?? {};
    const entries = Object.fromEntries(
      CONTEST_KEYS.map((k) => [k, mine[k] ?? null]),
    ) as TeamSubmissions["entries"];
    const stamps = CONTEST_KEYS.map((k) => entries[k]?.updatedAt ?? null).filter(
      (x): x is string => x !== null,
    );
    return {
      teamId: t.id,
      teamName: t.name,
      entries,
      lastUpdatedAt: stamps.length ? stamps.reduce((a, b) => (a > b ? a : b)) : null,
    };
  });
  rows.sort((a, b) => {
    if (a.lastUpdatedAt && b.lastUpdatedAt) return b.lastUpdatedAt.localeCompare(a.lastUpdatedAt);
    if (a.lastUpdatedAt) return -1;
    if (b.lastUpdatedAt) return 1;
    return a.teamName.localeCompare(b.teamName, "id");
  });
  return { totalTeams: teams.length, contests, teams: rows };
}

const needsQuote = (s: string) => /[",;\t\n\r]/.test(s) || s !== s.trim();
export const csvCell = (s: string) => (needsQuote(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV satu lomba: tim, judul, deskripsi, link, jumlah kirim, waktu (ISO). Tim yang belum mengirim ikut dengan kolom kosong. */
export function submissionsCsv(board: ContestBoard): string {
  const lines = ["tim,judul,deskripsi,link,jumlah_kirim,pertama_dikirim,terakhir_dikirim"];
  for (const r of board.rows) {
    lines.push(
      [
        csvCell(r.teamName),
        csvCell(r.title ?? ""),
        csvCell(r.description ?? ""),
        csvCell(r.url ?? ""),
        String(r.submitCount),
        r.firstSubmittedAt ?? "",
        r.updatedAt ?? "",
      ].join(","),
    );
  }
  return lines.join("\n") + "\n";
}

/** Nama berkas unduhan, mis. `kiriman-scratch.csv`. */
export function submissionsFilename(contest: ContestKey): string {
  return `kiriman-${CONTESTS[contest].key}.csv`;
}
