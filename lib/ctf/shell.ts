import { formatTimeWib } from "@/lib/money";
import { TERMINAL_COMMANDS, type TerminalConfig } from "@/lib/ctf/terminal";
import {
  CATEGORY_KEYS,
  CATEGORY_LABEL,
  DIFFICULTY_KEYS,
  DIFFICULTY_LABEL,
  firstBloodBonus,
  formatClock,
  groupByPhase,
  hintConfirmText,
  liveRemaining,
  livePhaseRemaining,
  lockMessage,
  STATE_LABEL,
  type ActivityItem,
  type Announcement,
  type ChallengeDetail,
  type ChallengeItem,
  type ChallengeState,
  type CtfCategory,
  type CtfClock,
  type CtfDifficulty,
  type CtfScoring,
  type CtfState,
  type LeaderRow,
  activityLine,
} from "@/lib/ctf/view";

/**
 * Shell permainan CTF (halaman /ctf): semua aksi peserta berupa perintah yang diketik. Berkas ini MURNI (tanpa jaringan dan
 * React): pengurai baris perintah, pemilihan target, dan penyusun teks keluaran. Eksekusinya (kirim flag, buka hint, perintah
 * di server soal) ada di components/ctf/ctf-workspace.tsx dan tetap memakai aksi server yang sama. Tidak ada shell sungguhan.
 */

export const SHELL_LINE_MAX = 200;

export type GameCommandInfo = { name: string; usage: string; desc: string };

/** Perintah permainan, urutan = urutan di `help`. Selalu didahulukan bila bentrok dengan perintah di server soal. */
export const GAME_COMMANDS: GameCommandInfo[] = [
  { name: "help", usage: "help", desc: "Daftar perintah" },
  { name: "targets", usage: "targets [filter]", desc: "Daftar soal (kategori, level, status)" },
  { name: "open", usage: "open <no|judul>", desc: "Buka soal" },
  { name: "close", usage: "close [no]", desc: "Tutup window soal" },
  { name: "flag", usage: "flag <jawaban>", desc: "Kirim jawaban" },
  { name: "choose", usage: "choose <no>", desc: "Jawab pilihan ganda" },
  { name: "hint", usage: "hint [n]", desc: "Lihat hint (hint n yes = buka)" },
  { name: "map", usage: "map", desc: "Peta rantai soal" },
  { name: "status", usage: "status", desc: "Skor dan peringkat" },
  { name: "time", usage: "time", desc: "Sisa waktu" },
  { name: "scoreboard", usage: "scoreboard", desc: "Sepuluh tim teratas" },
  { name: "feed", usage: "feed", desc: "Solve terbaru" },
  { name: "motd", usage: "motd", desc: "Pengumuman" },
  { name: "clear", usage: "clear", desc: "Bersihkan layar" },
  { name: "exit", usage: "exit", desc: "Keluar dari server soal" },
];

export const GAME_COMMAND_NAMES = GAME_COMMANDS.map((c) => c.name);

type SimpleName = "help" | "map" | "status" | "time" | "scoreboard" | "feed" | "motd" | "clear" | "exit";
const SIMPLE = new Set<string>(["help", "map", "status", "time", "scoreboard", "feed", "motd", "clear", "exit"]);

export type ParsedLine =
  | { type: "noop" }
  | { type: "simple"; name: SimpleName }
  | { type: "targets"; args: string[] }
  | { type: "open"; ref: string }
  | { type: "close"; ref: string }
  | { type: "flag"; answer: string }
  | { type: "choose"; ref: string }
  | { type: "hint"; args: string[] }
  | { type: "error"; message: string }
  /** Bukan perintah permainan: diteruskan ke server soal bila tersambung. */
  | { type: "other"; line: string; word: string };

/** Buang tanda kutip pembungkus yang serasi: `"FLAG{a b}"` menjadi `FLAG{a b}`. */
export function stripQuotes(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && (t[0] === '"' || t[0] === "'") && t[t.length - 1] === t[0]) return t.slice(1, -1).trim();
  return t;
}

/** Urai satu baris. Perintah permainan tidak bisa dipipa; `flag` mengambil sisa baris apa adanya (| dan { } boleh). */
export function parseGameCommand(line: string): ParsedLine {
  const text = line.trim();
  if (text === "") return { type: "noop" };
  if (text.length > SHELL_LINE_MAX) return { type: "error", message: `bash: baris terlalu panjang (maksimal ${SHELL_LINE_MAX} huruf)` };
  const m = /^(\S+)(?:\s+([\s\S]*))?$/.exec(text);
  const word = m ? m[1] : text;
  const rest = (m?.[2] ?? "").trim();

  if (word === "flag") {
    const answer = stripQuotes(rest);
    return answer === "" ? { type: "error", message: "Pemakaian: flag <jawaban>" } : { type: "flag", answer };
  }
  if (!GAME_COMMAND_NAMES.includes(word)) return { type: "other", line: text, word };
  if (text.includes("|")) return { type: "error", message: `Perintah ${word} tidak bisa dipakai dengan pipe (|).` };

  const args = rest === "" ? [] : rest.split(/\s+/);
  if (SIMPLE.has(word)) return { type: "simple", name: word as SimpleName };
  switch (word) {
    case "targets":
      return { type: "targets", args };
    case "open":
      return rest === "" ? { type: "error", message: "Pemakaian: open <no|judul>. Lihat nomornya dengan: targets" } : { type: "open", ref: stripQuotes(rest) };
    case "close":
      return { type: "close", ref: stripQuotes(rest) };
    case "choose":
      return args.length === 1 ? { type: "choose", ref: args[0] } : { type: "error", message: "Pemakaian: choose <no>. Nomor opsi tampil di window soal." };
    case "hint":
      return { type: "hint", args };
    default:
      return { type: "other", line: text, word };
  }
}

/** Alasan pengiriman flag/hint dan perintah server soal ditutup, dari jam server. */
export function closedReason(state: CtfState): string | null {
  if (state === "setup") return "Kompetisi belum dimulai.";
  if (state === "paused") return "Kompetisi sedang dijeda. Pengiriman ditutup sementara.";
  if (state === "finished") return "Kompetisi sudah selesai. Pengiriman ditutup.";
  return null;
}

// ---------------------------------------------------------------- target

/** Urutan tetap penomoran target: mengikuti kelompok fase dan urutan dari server. */
export function orderedTargets(items: ChallengeItem[]): ChallengeItem[] {
  return groupByPhase(items).flatMap((g) => g.items);
}

export function targetNumber(items: ChallengeItem[], id: string): number | null {
  const i = orderedTargets(items).findIndex((c) => c.id === id);
  return i < 0 ? null : i + 1;
}

export type TargetLookup = { ok: true; item: ChallengeItem; no: number } | { ok: false; error: string };

/** Nomor (dari `targets`), judul persis, atau awalan/bagian judul yang cocok dengan tepat satu target. */
export function resolveTarget(ref: string, items: ChallengeItem[]): TargetLookup {
  const list = orderedTargets(items);
  const key = ref.trim().toLowerCase();
  if (key === "") return { ok: false, error: "Sebut nomor atau judul target. Lihat daftarnya dengan: targets" };
  if (/^\d+$/.test(key)) {
    const no = Number(key);
    const item = list[no - 1];
    return item ? { ok: true, item, no } : { ok: false, error: `Tidak ada target nomor ${no}. Lihat daftarnya dengan: targets` };
  }
  const exact = list.findIndex((c) => c.title.toLowerCase() === key);
  if (exact >= 0) return { ok: true, item: list[exact], no: exact + 1 };
  const hits = list.map((c, i) => ({ c, i })).filter(({ c }) => c.title.toLowerCase().includes(key));
  if (hits.length === 1) return { ok: true, item: hits[0].c, no: hits[0].i + 1 };
  if (hits.length === 0) return { ok: false, error: `Tidak ada target "${ref}". Lihat daftarnya dengan: targets` };
  return { ok: false, error: `"${ref}" cocok dengan ${hits.length} target. Pakai nomornya: ${hits.map((h) => h.i + 1).join(", ")}.` };
}

type TargetFilter = { category?: CtfCategory; difficulty?: CtfDifficulty; status?: ChallengeState };

const STATUS_WORDS: Record<string, ChallengeState> = {
  open: "available",
  available: "available",
  tersedia: "available",
  solved: "solved",
  selesai: "solved",
  locked: "locked",
  terkunci: "locked",
};

function parseFilter(args: string[]): { filter: TargetFilter } | { error: string } {
  const filter: TargetFilter = {};
  for (const raw of args) {
    const a = raw.toLowerCase();
    const cat = CATEGORY_KEYS.find((k) => k === a || CATEGORY_LABEL[k].toLowerCase() === a);
    const diff = DIFFICULTY_KEYS.find((k) => k === a || DIFFICULTY_LABEL[k].toLowerCase() === a);
    if (cat) filter.category = cat;
    else if (diff) filter.difficulty = diff;
    else if (STATUS_WORDS[a]) filter.status = STATUS_WORDS[a];
    else {
      return {
        error: `Filter tidak dikenal: ${raw}. Pakai kategori (${CATEGORY_KEYS.join(", ")}), kesulitan (${DIFFICULTY_KEYS.join(", ")}), atau status (open, solved, locked).`,
      };
    }
  }
  return { filter };
}

const STATUS_TAG: Record<ChallengeState, string> = { available: "[OPEN]", solved: "[SOLVED]", locked: "[LOCKED]" };

export function renderTargets(items: ChallengeItem[], args: string[], scoring: CtfScoring, state: CtfState): string {
  if (state === "setup") return "Daftar target muncul begitu kompetisi dimulai.";
  const parsed = parseFilter(args);
  if ("error" in parsed) return parsed.error;
  const f = parsed.filter;
  const all = orderedTargets(items);
  if (all.length === 0) return "Belum ada target.";
  const lines: string[] = [];
  let lastPhase: string | null = null;
  let shown = 0;
  all.forEach((c, i) => {
    if (f.category && c.category !== f.category) return;
    if (f.difficulty && c.difficulty !== f.difficulty) return;
    if (f.status && c.status !== f.status) return;
    const phase = c.phaseName ?? "Lainnya";
    if (phase !== lastPhase) {
      if (lastPhase !== null) lines.push("");
      lines.push(`// ${phase}`);
      lastPhase = phase;
    }
    shown++;
    const pts = c.status === "solved" && c.pointsAwarded !== null ? `+${c.pointsAwarded}` : String(c.pointsNow);
    const fb = c.status === "available" && c.solveCount === 0 ? `  FIRST BLOOD +${firstBloodBonus(c.points, scoring)}` : "";
    lines.push(`${String(i + 1).padStart(2)}  ${STATUS_TAG[c.status].padEnd(8)} ${pts.padStart(5)}  ${c.title}  (${c.category}/${c.difficulty})${fb}`);
    if (c.status === "locked") lines.push(`      -> ${lockMessage(c)}`);
  });
  if (shown === 0) return "Tidak ada target yang cocok dengan filter.";
  lines.push("", "Buka dengan: open <no>");
  return lines.join("\n");
}

// ---------------------------------------------------------------- bantuan

/** Satu baris help: sintaks, lalu (bila ada) penjelasan singkat sesudah celah ≥ 2 spasi. */
function row(usage: string, desc?: string): string {
  if (!desc) return `  ${usage}`;
  return `  ${usage.length >= 18 ? `${usage}  ` : usage.padEnd(18)}${desc}`;
}

/** Bagian server soal: sintaks perintah bawaan yang diizinkan (tanpa penjelasan panjang) dan perintah skrip dengan keterangannya. */
function serverRows(sandbox: TerminalConfig): string[] {
  const allowed = new Set(sandbox.allowed);
  return [
    ...TERMINAL_COMMANDS.filter((c) => allowed.has(c.name) && c.name !== "help").map((c) => row(c.usage)),
    ...sandbox.cue.map((c) => row(c.cmd, c.desc)),
    "  Sambung dengan pipe: cmd | cmd",
  ];
}

/** `help`: perintah permainan, ditambah perintah di server soal bila sedang tersambung. */
export function renderHelp(sandbox: TerminalConfig | null): string {
  const lines = ["Perintah:", ...GAME_COMMANDS.map((c) => row(c.usage, c.desc))];
  if (sandbox) lines.push(`Server ${sandbox.user}@${sandbox.host} (exit untuk keluar):`, ...serverRows(sandbox));
  return lines.join("\n");
}

/** `help` di kotak coba admin (hanya perintah server soal, tanpa perintah permainan). */
export function renderSandboxHelp(sandbox: TerminalConfig): string {
  return [`Server ${sandbox.user}@${sandbox.host}:`, ...serverRows(sandbox)].join("\n");
}

// ---------------------------------------------------------------- keluaran lain

export function renderStatus(clock: CtfClock, items: ChallengeItem[]): string {
  const solved = items.filter((c) => c.status === "solved").length;
  return [
    "Tim kalian",
    `  Skor       : ${clock.me?.score ?? 0}`,
    `  Peringkat  : ${clock.me ? `#${clock.me.rank}${clock.frozen ? " (papan skor beku)" : ""}` : "-"}`,
    `  Selesai    : ${clock.me?.solved ?? solved}/${items.length}`,
    `  Kompetisi  : ${STATE_LABEL[clock.state]}`,
  ].join("\n");
}

export function renderTime(clock: CtfClock, sinceReceivedSec: number): string {
  if (clock.state === "setup") return `Belum dimulai. Durasi ${formatClock(clock.totalSec)}.`;
  if (clock.state === "finished") return "Waktu kompetisi sudah habis.";
  const left = formatClock(liveRemaining(clock, sinceReceivedSec));
  const phaseLeft = livePhaseRemaining(clock, sinceReceivedSec);
  const phase = clock.phase ? ` · fase ${clock.phase.name}${phaseLeft !== null ? ` (${formatClock(phaseLeft)} lagi)` : ""}` : "";
  return `T-minus ${left}${clock.state === "paused" ? " (dijeda)" : ""}${phase}`;
}

export function renderScoreboard(rows: LeaderRow[], frozen: boolean): string {
  const line = (r: LeaderRow) =>
    `${String(r.rank).padStart(2)}  ${String(r.score).padStart(5)}  ${String(r.solved).padStart(2)} solved  ${r.name}${r.isMe ? "  <- kalian" : ""}`;
  const top = rows.slice(0, 10);
  const lines = [frozen ? "Scoreboard (BEKU: yang tampil keadaan saat dibekukan)" : "Scoreboard", ...top.map(line)];
  const me = rows.find((r) => r.isMe);
  if (me && !top.some((r) => r.teamId === me.teamId)) lines.push("  ...", line(me));
  if (top.length === 0) lines.push("  Belum ada skor.");
  return lines.join("\n");
}

export function renderFeed(items: ActivityItem[], frozen: boolean): string {
  const lines = items.slice(0, 10).map((a) => `${formatTimeWib(a.solvedAt)}  ${activityLine(a)}`);
  const head = frozen ? "Aktivitas (BEKU: solve baru tidak tampil)" : "Aktivitas";
  return [head, ...(lines.length > 0 ? lines : ["  Belum ada solve."])].join("\n");
}

export function renderMotd(items: Announcement[]): string {
  if (items.length === 0) return "Belum ada pengumuman.";
  return items
    .slice(0, 3)
    .map((a) => `[${formatTimeWib(a.createdAt)} WIB] ${a.body}`)
    .join("\n");
}

// ---------------------------------------------------------------- soal aktif

/** Keluaran setelah `open`: ringkas, karena isi soal ada di window. Opsi pilihan ganda juga dicetak di sini (bernomor). */
export function renderOpened(d: ChallengeDetail, no: number | null): string {
  const lines = [
    `${no !== null ? `#${no} ` : ""}${d.title}`,
    `${CATEGORY_LABEL[d.category]} · ${DIFFICULTY_LABEL[d.difficulty]} · ${d.solved ? `selesai +${d.pointsAwarded ?? d.points}` : `${d.pointsNow} poin`}`,
    "Baca soalnya di window.",
  ];
  if (d.solved) {
    lines.push("Soal ini sudah kalian selesaikan.");
  } else if (d.kind === "choice") {
    lines.push("Pilihan:", ...d.options.map((o, i) => `  ${i + 1}) ${o}`), "Jawab dengan: choose <no>");
  } else {
    lines.push("Jawab dengan: flag <jawaban>");
  }
  return lines.join("\n");
}

export type ChooseLookup = { ok: true; answer: string; no: number } | { ok: false; error: string };

export function chooseToAnswer(options: string[], ref: string): ChooseLookup {
  if (!/^\d+$/.test(ref)) return { ok: false, error: "Pemakaian: choose <no>. Nomor opsi tampil di window soal." };
  const no = Number(ref);
  const answer = options[no - 1];
  return answer === undefined ? { ok: false, error: `Tidak ada opsi nomor ${no}. Pilih 1 sampai ${options.length}.` } : { ok: true, answer, no };
}

export function renderHintList(d: ChallengeDetail): string {
  if (d.hints.length === 0) return "Soal ini tidak punya hint.";
  const next = d.hints.find((h) => !h.unlocked)?.level ?? null;
  const lines = [`Hint untuk "${d.title}"`];
  for (const h of d.hints) {
    if (h.unlocked) lines.push(`  Hint ${h.level} [terbuka]`, `    ${h.body ?? ""}`.replace(/\n/g, "\n    "));
    else lines.push(`  Hint ${h.level} [terkunci] ${h.cost > 0 ? `-${h.cost} poin` : "gratis"}`);
  }
  if (next !== null) lines.push("", `Ketik: hint ${next}  (lihat biayanya sebelum membuka)`);
  return lines.join("\n");
}

/** `hint n`: isi hint bila sudah terbuka; bila belum, konsekuensi poin lebih dulu (PRD bagian 8). */
export function renderHintInfo(d: ChallengeDetail, level: number): string {
  const h = d.hints.find((x) => x.level === level);
  if (!h) return `Tidak ada hint ${level}. Lihat daftarnya dengan: hint`;
  if (h.unlocked) return `Hint ${h.level}:\n${h.body ?? ""}`;
  const next = d.hints.find((x) => !x.unlocked)?.level ?? null;
  if (next !== level) return `Buka hint ${next ?? "sebelumnya"} dulu: hint dibuka berurutan.`;
  return `${hintConfirmText(h.level, h.cost)}\nKetik: hint ${h.level} yes  untuk membuka.`;
}

// ---------------------------------------------------------------- boot

export function bootText(motd: Announcement[]): string {
  const lines = [
    "CTF Classmeet · terminal peserta",
    "Semua aksi lewat perintah. Mulai dengan: targets   (bantuan: help)",
    "Kirim jawaban dengan: flag <jawaban>",
  ];
  if (motd.length > 0) lines.push("", `[motd] ${motd[0].body}`);
  return lines.join("\n");
}
