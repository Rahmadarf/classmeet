import { csvCell } from "@/lib/submit/admin";
import type { AdminTerminal, TerminalConfig } from "./terminal";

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


/**
 * Parameter skor dinamis (persen), disimpan di `ctf_event` dan diubah admin sebelum kompetisi mulai. Bawaan: turun 8% per tim
 * yang sudah solve, lantai 50% dari poin dasar, bonus First Blood 20% dari poin dasar.
 */
export type CtfScoring = { decayPct: number; floorPct: number; firstBloodPct: number };
export const DEFAULT_SCORING: CtfScoring = { decayPct: 8, floorPct: 50, firstBloodPct: 20 };


/** Panjang minimum flag isian yang aman dari tebakan beruntun (jawaban 3 digit tertebak dalam menit). */
export const MIN_FLAG_LENGTH = 6;

/** Flag (tanpa pembungkus FLAG{...}) yang lebih pendek dari batas aman; dipakai peringatan non-blokir di builder admin. */
export function shortFlags(flags: string[], min = MIN_FLAG_LENGTH): string[] {
  return flags.filter((f) => {
    const m = /^flag\{(.*)\}$/i.exec(f.trim());
    return (m ? m[1] : f).trim().length < min;
  });
}

/**
 * Poin (sebelum penalti hint) untuk solve berikutnya bila `priorSolves` tim sudah solve. Challenge `final` tidak turun.
 * Cermin `ctf_dynamic_points` di scripts/sql/ctf.sql: aritmetika bilangan bulat, dibulatkan ke atas pada .5, supaya
 * pratinjau admin sama persis dengan yang dihitung database.
 */
export function dynamicPoints(base: number, difficulty: CtfDifficulty, priorSolves: number, s: CtfScoring = DEFAULT_SCORING): number {
  if (difficulty === "final" || priorSolves <= 0) return base;
  const pct = Math.max(s.floorPct, 100 - s.decayPct * priorSolves);
  return Math.floor((base * pct + 50) / 100);
}

/** Bonus First Blood untuk tim yang solve pertama (tidak dikurangi penalti hint). Cermin `ctf_submit_flag`. */
export function firstBloodBonus(base: number, s: CtfScoring = DEFAULT_SCORING): number {
  return Math.floor((base * s.firstBloodPct + 50) / 100);
}

export const KIND_KEYS = ["text", "number", "choice", "sequence", "cipher", "terminal"] as const;
export type CtfKind = (typeof KIND_KEYS)[number];
export const KIND_LABEL: Record<CtfKind, string> = {
  text: "Teks / flag",
  number: "Angka",
  choice: "Pilihan ganda",
  sequence: "Urutan / pola",
  cipher: "Sandi / decoder",
  terminal: "Terminal (ketik perintah)",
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
/** Mengapa challenge terkunci: menunggu fasenya, menunggu prasyarat (soal berantai), atau keduanya. */
export type LockReason = "phase" | "chain" | "both";
export type Prerequisite = { id: string; title: string; solved: boolean };

export type CtfPhaseInfo = { id: number; name: string; durationMin: number; hintsFree: boolean; startsSec: number };

export type CtfClock = {
  /** Keadaan efektif: `open` yang waktunya habis sudah `finished`. */
  state: CtfState;
  rawState: CtfState;
  /** Awal putaran (null saat setup/setelah reset); dipakai sebagai kunci penyimpanan lokal supaya riwayat putaran lama tidak ikut. */
  startedAt: string | null;
  elapsedSec: number;
  totalSec: number;
  remainingSec: number;
  serverNowMs: number;
  phase: { id: number; name: string; hintsFree: boolean; endsInSec: number } | null;
  phases: CtfPhaseInfo[];
  /** Hanya untuk tim: peringkat, skor, dan jumlah solved tim sendiri. */
  me: { rank: number; score: number; solved: number } | null;
  /** Papan skor publik (tim dan layar display) dibekukan admin; `frozenAt` = batas waktu data yang ditampilkan. */
  frozen: boolean;
  frozenAt: string | null;
  scoring: CtfScoring;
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
  lockReason: LockReason | null;
  solvedAt: string | null;
  pointsAwarded: number | null;
  /** Berapa tim yang sudah solve, dan poin dasar yang akan didapat solve berikutnya (sebelum penalti hint). */
  solveCount: number;
  pointsNow: number;
  /** Prasyarat (hanya yang terbit) beserta status selesai tim ini. Kosong = tidak berantai. */
  requires: Prerequisite[];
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
  /** Hanya untuk tipe terminal: bagian publik (intro, perintah boleh, cue). Isi file tidak pernah dikirim ke peserta. */
  terminal: TerminalConfig | null;
  attachments: Attachment[];
  solved: boolean;
  pointsAwarded: number | null;
  solvedAt: string | null;
  /** Urutan solve tim ini (1 = First Blood) dan bonusnya; null bila belum solve atau solve lama. */
  solveRank: number | null;
  bonusPoints: number;
  solveCount: number;
  pointsNow: number;
  requires: Prerequisite[];
  /** Challenge terbit yang dibuka oleh challenge ini. */
  unlocks: { id: string; title: string }[];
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

/** Satu solve di feed aktivitas (`ctf_activity`): First Blood = `solveRank` 1. */
export type ActivityItem = {
  key: string;
  teamId: string;
  team: string;
  challengeId: string;
  challenge: string;
  pointsAwarded: number;
  bonusPoints: number;
  solveRank: number | null;
  firstBlood: boolean;
  solvedAt: string;
};

export type SubmitOutcome =
  | { result: "correct"; pointsAwarded: number; hintPenalty: number; bonusPoints: number; firstBlood: boolean; solveRank: number }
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
  /** Poin untuk solve berikutnya menurut skor dinamis, dan id prasyaratnya. */
  pointsNow: number;
  requires: string[];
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
  /** Id challenge yang harus diselesaikan lebih dulu. */
  requires: string[];
  /** Definisi terminal lengkap (file dan skrip); null bila bukan tipe terminal. */
  terminal: AdminTerminal | null;
  solves: number;
  pointsNow: number;
};

/** Satu perintah terminal tim (monitor admin). */
export type AdminTerminalLogRow = {
  id: number;
  teamId: string;
  team: string;
  challengeId: string;
  challenge: string;
  line: string;
  ok: boolean;
  createdAt: string;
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
    /** Urutan solve (1 = First Blood), bonusnya, dan poin dinamis sebelum penalti; null/0 untuk solve lama. */
    solveRank: number | null;
    bonusPoints: number;
    baseAwarded: number | null;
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
    case "correct": {
      const head = o.firstBlood ? "FIRST BLOOD!" : "Benar!";
      const notes: string[] = [];
      if (o.firstBlood && o.bonusPoints > 0) notes.push(`termasuk bonus ${o.bonusPoints}`);
      if (o.hintPenalty > 0) notes.push(`sudah dikurangi ${o.hintPenalty} untuk hint`);
      return `${head} +${o.pointsAwarded} poin${notes.length > 0 ? ` (${notes.join(", ")})` : ""}.`;
    }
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
  const lines = ["tipe,tim,challenge,poin,penalti_hint,waktu,alasan,urutan_solve,first_blood,bonus"];
  for (const s of r.solves) {
    lines.push(
      [
        "solve",
        csvCell(s.team),
        csvCell(s.challenge),
        String(s.pointsAwarded),
        String(s.hintPenalty),
        s.solvedAt,
        "",
        s.solveRank === null ? "" : String(s.solveRank),
        s.solveRank === 1 ? "ya" : "",
        s.bonusPoints > 0 ? String(s.bonusPoints) : "",
      ].join(","),
    );
  }
  for (const a of r.adjustments) {
    lines.push(["koreksi", csvCell(a.team), "", String(a.delta), "", a.createdAt, csvCell(a.reason), "", "", ""].join(","));
  }
  return lines.join("\n") + "\n";
}

export const LEADERBOARD_FILENAME = "ctf-peringkat.csv";
export const DETAIL_FILENAME = "ctf-rincian.csv";

/** Lampiran hanya boleh berkas lokal `/ctf/...` atau gambar https (sama dengan validasi `admin_ctf_save_challenge`). */
export function isAllowedAttachmentUrl(url: string): boolean {
  return /^(\/ctf\/[A-Za-z0-9._/-]+|https:\/\/[^\s]+)$/.test(url);
}

/** Alasan challenge terkunci dalam kalimat untuk kartu dan detail. */
export function lockMessage(item: Pick<ChallengeItem, "lockReason" | "requires">): string {
  const waiting = item.requires.filter((r) => !r.solved).map((r) => r.title);
  const chain = waiting.length > 0 ? `Selesaikan dulu: ${waiting.join(", ")}` : "Selesaikan prasyaratnya dulu";
  if (item.lockReason === "chain") return chain;
  if (item.lockReason === "both") return `${chain}, lalu tunggu fasenya tiba`;
  return "Belum dibuka: menunggu fasenya tiba";
}

/** Satu baris feed bergaya log: "tim menembus <challenge> (+poin)". */
export function activityLine(a: Pick<ActivityItem, "team" | "challenge" | "pointsAwarded" | "firstBlood">): string {
  return `${a.team} ${a.firstBlood ? "FIRST BLOOD" : "menembus"} "${a.challenge}" (+${a.pointsAwarded})`;
}

// ---------- peta target (soal berantai) ----------
export type MapNode = { id: string; item: ChallengeItem; col: number; row: number };
export type MapEdge = { from: string; to: string };
export type TargetMap = {
  nodes: MapNode[];
  edges: MapEdge[];
  cols: number;
  rows: number;
  /** Challenge tanpa hubungan prasyarat; tidak digambar di peta, tetap ada di daftar. */
  standalone: ChallengeItem[];
};

/**
 * Tata letak peta target: kolom = kedalaman rantai terpanjang dari akar (tanpa prasyarat = kolom 0), baris = urutan daftar di
 * kolom itu. Hanya challenge yang terhubung (punya prasyarat atau menjadi prasyarat) yang digambar. Siklus tidak mungkin dari
 * database; dijaga saja supaya tidak rekursi tanpa akhir.
 */
export function layoutMap(items: ChallengeItem[]): TargetMap {
  const byId = new Map(items.map((i) => [i.id, i]));
  const edges: MapEdge[] = [];
  for (const it of items) for (const r of it.requires) if (byId.has(r.id)) edges.push({ from: r.id, to: it.id });
  const connected = new Set(edges.flatMap((e) => [e.from, e.to]));

  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let d = 0;
    for (const r of byId.get(id)?.requires ?? []) if (byId.has(r.id)) d = Math.max(d, depthOf(r.id) + 1);
    visiting.delete(id);
    depth.set(id, d);
    return d;
  };

  const rowsInCol = new Map<number, number>();
  const nodes: MapNode[] = [];
  for (const it of items) {
    if (!connected.has(it.id)) continue;
    const col = depthOf(it.id);
    const row = rowsInCol.get(col) ?? 0;
    rowsInCol.set(col, row + 1);
    nodes.push({ id: it.id, item: it, col, row });
  }
  return {
    nodes,
    edges,
    cols: nodes.length === 0 ? 0 : Math.max(...nodes.map((n) => n.col)) + 1,
    rows: Math.max(0, ...rowsInCol.values()),
    standalone: items.filter((i) => !connected.has(i.id)),
  };
}
