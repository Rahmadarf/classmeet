import { csvCell } from "@/lib/submit/admin";

/** Tipe dan fungsi murni modul CTF (scripts/sql/ctf.sql). Tidak menyentuh jaringan, jadi mudah diuji. */

export type CtfState = "setup" | "open" | "paused" | "finished";

export const STATE_LABEL: Record<CtfState, string> = {
  setup: "Belum dimulai",
  open: "Berlangsung",
  paused: "Dijeda",
  finished: "Selesai",
};

export const CATEGORY_KEYS = ["logic", "crypto", "observation", "algorithm", "deduction", "final"] as const;
export type CtfCategory = (typeof CATEGORY_KEYS)[number];
export const CATEGORY_LABEL: Record<CtfCategory, string> = {
  logic: "Logical Reasoning",
  crypto: "Cryptography & Decoding",
  observation: "Observation & Detective",
  algorithm: "Algorithmic Thinking",
  deduction: "Deduction & Problem Solving",
  final: "Final Challenge",
};

export const DIFFICULTY_KEYS = ["easy", "normal", "medium", "hard", "expert", "final"] as const;
export type CtfDifficulty = (typeof DIFFICULTY_KEYS)[number];
export const DIFFICULTY_LABEL: Record<CtfDifficulty, string> = {
  easy: "Easy",
  normal: "Normal",
  medium: "Medium",
  hard: "Hard",
  expert: "Expert",
  final: "Final",
};
/** Poin awal menurut PRD bagian 7; admin boleh mengubahnya per challenge. Final ditetapkan panitia. */
export const DEFAULT_POINTS: Record<CtfDifficulty, number> = {
  easy: 100,
  normal: 200,
  medium: 300,
  hard: 500,
  expert: 800,
  final: 1000,
};

export const KIND_KEYS = ["text", "number", "choice", "sequence", "cipher"] as const;
export type CtfKind = (typeof KIND_KEYS)[number];
export const KIND_LABEL: Record<CtfKind, string> = {
  text: "Teks / flag",
  number: "Angka",
  choice: "Pilihan ganda",
  sequence: "Urutan / pola",
  cipher: "Sandi / decoder",
};

export const STATUS_KEYS = ["draft", "published", "hidden", "archived"] as const;
export type CtfStatus = (typeof STATUS_KEYS)[number];
export const STATUS_LABEL: Record<CtfStatus, string> = {
  draft: "Draft",
  published: "Terbit",
  hidden: "Disembunyikan",
  archived: "Arsip",
};

export type ChallengeState = "locked" | "available" | "solved";

export type CtfPhaseInfo = { id: number; name: string; durationMin: number; hintsFree: boolean; startsSec: number };

export type CtfClock = {
  /** Keadaan efektif: `open` yang waktunya habis sudah `finished`. */
  state: CtfState;
  rawState: CtfState;
  elapsedSec: number;
  totalSec: number;
  remainingSec: number;
  serverNowMs: number;
  phase: { id: number; name: string; hintsFree: boolean; endsInSec: number } | null;
  phases: CtfPhaseInfo[];
  /** Hanya untuk tim: peringkat, skor, dan jumlah solved tim sendiri. */
  me: { rank: number; score: number; solved: number } | null;
};

export type ChallengeItem = {
  id: string;
  title: string;
  category: CtfCategory;
  difficulty: CtfDifficulty;
  points: number;
  kind: CtfKind;
  phaseId: number | null;
  phaseName: string | null;
  status: ChallengeState;
  solvedAt: string | null;
  pointsAwarded: number | null;
  hintsTotal: number;
  hintsUnlocked: number;
};

export type HintView = { level: number; cost: number; unlocked: boolean; costPaid: number | null; body: string | null };
export type Attachment = { url: string; label: string };

export type ChallengeDetail = {
  id: string;
  title: string;
  category: CtfCategory;
  difficulty: CtfDifficulty;
  points: number;
  description: string;
  instructions: string;
  kind: CtfKind;
  options: string[];
  attachments: Attachment[];
  solved: boolean;
  pointsAwarded: number | null;
  solvedAt: string | null;
  attempts: number;
  hints: HintView[];
};

export type LeaderRow = {
  rank: number;
  teamId: string;
  name: string;
  score: number;
  solved: number;
  lastAt: string | null;
  isMe: boolean;
};

export type Announcement = { id: number; body: string; createdAt: string };

export type SubmitOutcome =
  | { result: "correct"; pointsAwarded: number; hintPenalty: number }
  | { result: "incorrect"; attempts: number }
  | { result: "already_solved" };

/** Ringkasan challenge di layar admin. */
export type AdminChallengeRow = {
  id: string;
  title: string;
  category: CtfCategory;
  difficulty: CtfDifficulty;
  points: number;
  kind: CtfKind;
  status: CtfStatus;
  unlockMode: "open" | "phase";
  phaseId: number | null;
  phaseName: string | null;
  flags: number;
  hints: number;
  solves: number;
  attempts: number;
};

/** Satu challenge lengkap untuk form builder (hanya admin; memuat flag). */
export type AdminChallengeDetail = {
  id: string;
  title: string;
  category: CtfCategory;
  difficulty: CtfDifficulty;
  points: number;
  description: string;
  instructions: string;
  kind: CtfKind;
  options: string[];
  attachments: Attachment[];
  phaseId: number | null;
  position: number;
  unlockMode: "open" | "phase";
  status: CtfStatus;
  flags: string[];
  hints: { level: number; body: string; cost: number; unlocks: number }[];
  solves: number;
};

export type AdminSubmissionRow = {
  id: number;
  teamId: string;
  team: string;
  challengeId: string;
  challenge: string;
  answer: string;
  isCorrect: boolean;
  createdAt: string;
};

export type AdminResults = {
  leaderboard: { rank: number; teamId: string; name: string; score: number; solved: number; lastAt: string | null }[];
  solves: {
    teamId: string;
    team: string;
    challengeId: string;
    challenge: string;
    pointsAwarded: number;
    hintPenalty: number;
    solvedAt: string;
  }[];
  adjustments: { id: number; teamId: string; team: string; delta: number; reason: string; createdAt: string }[];
};

/** Format sisa waktu: `m:ss`, atau `h:mm:ss` bila satu jam atau lebih. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

/**
 * Sisa waktu yang ditampilkan antar polling. Hanya `open` yang berjalan; `paused`, `setup`, dan `finished` membeku
 * pada nilai dari server. `sinceReceivedSec` = detik sejak data diterima di browser.
 */
export function liveRemaining(clock: CtfClock, sinceReceivedSec: number): number {
  if (clock.state !== "open") return clock.remainingSec;
  return Math.max(0, clock.remainingSec - Math.max(0, sinceReceivedSec));
}

/** Sisa detik di fase sekarang, dengan aturan beku yang sama. */
export function livePhaseRemaining(clock: CtfClock, sinceReceivedSec: number): number | null {
  if (!clock.phase) return null;
  if (clock.state !== "open") return clock.phase.endsInSec;
  return Math.max(0, clock.phase.endsInSec - Math.max(0, sinceReceivedSec));
}

export type ChallengeFilter = {
  category?: CtfCategory | "all";
  difficulty?: CtfDifficulty | "all";
  status?: ChallengeState | "all";
};

export function filterChallenges(items: ChallengeItem[], f: ChallengeFilter): ChallengeItem[] {
  return items.filter(
    (c) =>
      (!f.category || f.category === "all" || c.category === f.category) &&
      (!f.difficulty || f.difficulty === "all" || c.difficulty === f.difficulty) &&
      (!f.status || f.status === "all" || c.status === f.status),
  );
}

/** Kelompokkan menurut fase, mempertahankan urutan daftar dari server. Tanpa fase masuk kelompok "Lainnya". */
export function groupByPhase(items: ChallengeItem[]): { phase: string; items: ChallengeItem[] }[] {
  const groups: { phase: string; items: ChallengeItem[] }[] = [];
  for (const c of items) {
    const name = c.phaseName ?? "Lainnya";
    const last = groups.find((g) => g.phase === name);
    if (last) last.items.push(c);
    else groups.push({ phase: name, items: [c] });
  }
  return groups;
}

/** Berapa challenge yang terbuka/selesai dari seluruh daftar, untuk ringkasan dashboard. */
export function challengeCounts(items: ChallengeItem[]) {
  let solved = 0;
  let available = 0;
  let locked = 0;
  for (const c of items) {
    if (c.status === "solved") solved++;
    else if (c.status === "available") available++;
    else locked++;
  }
  return { total: items.length, solved, available, locked };
}

/** Pesan hasil submit untuk toast. Tidak pernah membocorkan jawaban. */
export function outcomeMessage(o: SubmitOutcome): string {
  switch (o.result) {
    case "correct":
      return o.hintPenalty > 0
        ? `Benar! +${o.pointsAwarded} poin (sudah dikurangi ${o.hintPenalty} untuk hint).`
        : `Benar! +${o.pointsAwarded} poin.`;
    case "incorrect":
      return "Belum tepat. Coba lagi.";
    case "already_solved":
      return "Challenge ini sudah kalian selesaikan.";
  }
}

/** Teks konfirmasi sebelum membuka hint: konsekuensi poin selalu tampil lebih dulu (PRD bagian 8). */
export function hintConfirmText(level: number, cost: number): string {
  return cost > 0
    ? `Buka hint ${level}? Poin challenge ini berkurang ${cost} bila kalian berhasil menyelesaikannya. Hint tidak bisa ditutup lagi.`
    : `Buka hint ${level}? Hint ini gratis, tetapi tidak bisa ditutup lagi.`;
}

/** CSV peringkat akhir: peringkat, tim, skor, solved, waktu skor terakhir. */
export function leaderboardCsv(r: AdminResults): string {
  const lines = ["peringkat,tim,skor,solved,skor_terakhir_pada"];
  for (const row of r.leaderboard) {
    lines.push([String(row.rank), csvCell(row.name), String(row.score), String(row.solved), row.lastAt ?? ""].join(","));
  }
  return lines.join("\n") + "\n";
}

/** CSV rincian: satu baris per solve, lalu satu baris per koreksi skor (tipe `koreksi`, poin = selisih). */
export function detailCsv(r: AdminResults): string {
  const lines = ["tipe,tim,challenge,poin,penalti_hint,waktu,alasan"];
  for (const s of r.solves) {
    lines.push(
      ["solve", csvCell(s.team), csvCell(s.challenge), String(s.pointsAwarded), String(s.hintPenalty), s.solvedAt, ""].join(","),
    );
  }
  for (const a of r.adjustments) {
    lines.push(["koreksi", csvCell(a.team), "", String(a.delta), "", a.createdAt, csvCell(a.reason)].join(","));
  }
  return lines.join("\n") + "\n";
}

export const LEADERBOARD_FILENAME = "ctf-peringkat.csv";
export const DETAIL_FILENAME = "ctf-rincian.csv";

/** Lampiran hanya boleh berkas lokal `/ctf/...` atau gambar https (sama dengan validasi `admin_ctf_save_challenge`). */
export function isAllowedAttachmentUrl(url: string): boolean {
  return /^(\/ctf\/[A-Za-z0-9._/-]+|https:\/\/[^\s]+)$/.test(url);
}
