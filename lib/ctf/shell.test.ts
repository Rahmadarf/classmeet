import { describe, expect, it } from "vitest";
import {
  chooseToAnswer,
  closedReason,
  orderedTargets,
  parseGameCommand,
  renderHelp,
  renderHintInfo,
  renderHintList,
  renderOpened,
  renderSandboxHelp,
  renderScoreboard,
  renderTargets,
  renderTime,
  resolveTarget,
  stripQuotes,
  targetNumber,
} from "./shell";
import { DEFAULT_SCORING, type ChallengeDetail, type ChallengeItem, type CtfClock, type LeaderRow } from "./view";
import type { TerminalConfig } from "./terminal";

function item(over: Partial<ChallengeItem> & { id: string; title: string }): ChallengeItem {
  return {
    category: "logic",
    difficulty: "easy",
    points: 100,
    kind: "text",
    phaseId: 1,
    phaseName: "Fase 1",
    status: "available",
    lockReason: null,
    solvedAt: null,
    pointsAwarded: null,
    solveCount: 0,
    pointsNow: 100,
    requires: [],
    hintsTotal: 0,
    hintsUnlocked: 0,
    ...over,
  };
}

const items: ChallengeItem[] = [
  item({ id: "a", title: "Jejak di Server", phaseName: "Fase 1" }),
  item({ id: "b", title: "Sandi Berlapis", category: "crypto", phaseName: "Fase 2", status: "solved", pointsAwarded: 120 }),
  item({
    id: "c",
    title: "Log Mencurigakan",
    category: "observation",
    phaseName: "Fase 1",
    status: "locked",
    lockReason: "chain",
    requires: [{ id: "a", title: "Jejak di Server", solved: false }],
    solveCount: 2,
  }),
];

const sandbox: TerminalConfig = {
  intro: "",
  startDir: "/home/ctf",
  user: "ctf",
  host: "target",
  allowed: ["ls", "cat", "help"],
  cue: [{ cmd: "nmap target", desc: "Pindai port" }],
};

describe("parseGameCommand", () => {
  it("baris kosong dan perintah biasa", () => {
    expect(parseGameCommand("   ")).toEqual({ type: "noop" });
    expect(parseGameCommand("help")).toEqual({ type: "simple", name: "help" });
    expect(parseGameCommand("  scoreboard ")).toEqual({ type: "simple", name: "scoreboard" });
    expect(parseGameCommand("targets crypto solved")).toEqual({ type: "targets", args: ["crypto", "solved"] });
    expect(parseGameCommand("open 3")).toEqual({ type: "open", ref: "3" });
    expect(parseGameCommand('open "Sandi Berlapis"')).toEqual({ type: "open", ref: "Sandi Berlapis" });
    expect(parseGameCommand("close")).toEqual({ type: "close", ref: "" });
    expect(parseGameCommand("hint 2 yes")).toEqual({ type: "hint", args: ["2", "yes"] });
  });

  it("flag mengambil sisa baris apa adanya, termasuk | dan kurung", () => {
    expect(parseGameCommand("flag FLAG{a | b}")).toEqual({ type: "flag", answer: "FLAG{a | b}" });
    expect(parseGameCommand('flag "FLAG{x y}"')).toEqual({ type: "flag", answer: "FLAG{x y}" });
    expect(parseGameCommand("flag    spasi   dalam")).toEqual({ type: "flag", answer: "spasi   dalam" });
    expect(parseGameCommand("flag")).toMatchObject({ type: "error" });
    expect(parseGameCommand("flag   ")).toMatchObject({ type: "error" });
  });

  it("flagging bukan flag: kata yang sekadar berawalan flag diteruskan", () => {
    expect(parseGameCommand("flags x")).toMatchObject({ type: "other", word: "flags" });
  });

  it("choose butuh tepat satu nomor", () => {
    expect(parseGameCommand("choose 2")).toEqual({ type: "choose", ref: "2" });
    expect(parseGameCommand("choose")).toMatchObject({ type: "error" });
    expect(parseGameCommand("choose 1 2")).toMatchObject({ type: "error" });
  });

  it("perintah permainan tidak bisa dipipa; selain itu diteruskan sebagai other", () => {
    expect(parseGameCommand("help | grep x")).toMatchObject({ type: "error" });
    expect(parseGameCommand("cat a.txt | grep x")).toEqual({ type: "other", line: "cat a.txt | grep x", word: "cat" });
    expect(parseGameCommand("HELP")).toMatchObject({ type: "other" });
  });

  it("baris terlalu panjang ditolak", () => {
    expect(parseGameCommand("a".repeat(201))).toMatchObject({ type: "error" });
  });

  it("open tanpa argumen memberi petunjuk", () => {
    expect(parseGameCommand("open")).toMatchObject({ type: "error" });
  });
});

describe("stripQuotes", () => {
  it("hanya membuang kutip pembungkus yang serasi", () => {
    expect(stripQuotes("'a b'")).toBe("a b");
    expect(stripQuotes('"a')).toBe('"a');
    expect(stripQuotes(" x ")).toBe("x");
  });
});

describe("target", () => {
  it("penomoran mengikuti kelompok fase", () => {
    // Fase 1: a, c; Fase 2: b
    expect(orderedTargets(items).map((c) => c.id)).toEqual(["a", "c", "b"]);
    expect(targetNumber(items, "b")).toBe(3);
    expect(targetNumber(items, "zzz")).toBeNull();
  });

  it("resolveTarget: nomor, judul persis, sebagian judul unik, dan galat", () => {
    expect(resolveTarget("1", items)).toMatchObject({ ok: true, no: 1 });
    expect(resolveTarget("sandi berlapis", items)).toMatchObject({ ok: true, no: 3 });
    expect(resolveTarget("mencurigakan", items)).toMatchObject({ ok: true, no: 2 });
    expect(resolveTarget("9", items)).toMatchObject({ ok: false });
    expect(resolveTarget("tidak ada", items)).toMatchObject({ ok: false });
    expect(resolveTarget("", items)).toMatchObject({ ok: false });
    const dup = [item({ id: "x", title: "Soal Satu" }), item({ id: "y", title: "Soal Dua" })];
    const r = resolveTarget("soal", dup);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("1, 2");
  });
});

describe("renderTargets", () => {
  it("menampilkan nomor tetap, status, poin, fase, dan alasan terkunci", () => {
    const out = renderTargets(items, [], DEFAULT_SCORING, "open");
    expect(out).toContain("// Fase 1");
    expect(out).toContain("// Fase 2");
    expect(out).toMatch(/ 1 {2}\[OPEN\]\s+100 {2}Jejak di Server/);
    expect(out).toContain("FIRST BLOOD +20");
    expect(out).toMatch(/ 3 {2}\[SOLVED\]\s+\+120 {2}Sandi Berlapis/);
    expect(out).toContain("-> Selesaikan dulu: Jejak di Server");
    expect(out).toContain("Buka dengan: open <no>");
  });

  it("filter mempertahankan nomor aslinya", () => {
    const out = renderTargets(items, ["crypto"], DEFAULT_SCORING, "open");
    expect(out).toContain(" 3  [SOLVED]");
    expect(out).not.toContain("Jejak di Server");
    expect(renderTargets(items, ["locked"], DEFAULT_SCORING, "open")).toContain(" 2  [LOCKED]");
    expect(renderTargets(items, ["selesai"], DEFAULT_SCORING, "open")).toContain("Sandi Berlapis");
  });

  it("filter tak dikenal, kosong, dan belum dimulai", () => {
    expect(renderTargets(items, ["xyz"], DEFAULT_SCORING, "open")).toContain("Filter tidak dikenal: xyz");
    expect(renderTargets(items, ["hard"], DEFAULT_SCORING, "open")).toBe("Tidak ada target yang cocok dengan filter.");
    expect(renderTargets(items, [], DEFAULT_SCORING, "setup")).toContain("begitu kompetisi dimulai");
    expect(renderTargets([], [], DEFAULT_SCORING, "open")).toBe("Belum ada target.");
  });
});

describe("help", () => {
  it("shell utama memuat semua perintah permainan dan tidak menyebut cue card", () => {
    const out = renderHelp(null);
    for (const w of ["help", "targets", "open <no|judul>", "close", "flag <jawaban>", "choose <no>", "hint", "map", "status", "time", "scoreboard", "feed", "motd", "clear", "exit"]) {
      expect(out).toContain(w);
    }
    expect(out.toLowerCase()).not.toContain("cue card");
  });

  it("tersambung: perintah server soal ditambahkan (help sendiri tidak diulang)", () => {
    const out = renderHelp(sandbox);
    expect(out).toContain("Server ctf@target");
    expect(out).toContain("ls [-a] [-l] [folder]");
    expect(out).toContain("nmap target");
    expect(out).toContain("Pindai port");
    expect(out).not.toContain("grep [-i]");
    expect(out.match(/^ {2}help\b/gm)?.length).toBe(1);
  });

  it("ringkas: satu baris per perintah dan jauh lebih pendek dari sebelumnya", () => {
    const main = renderHelp(null).split("\n");
    expect(main).toHaveLength(16); // judul + 15 perintah
    expect(main.every((l) => l.length <= 60)).toBe(true);
    expect(renderHelp(sandbox).split("\n").length).toBeLessThanOrEqual(24);
  });

  it("help kotak coba admin hanya berisi perintah server", () => {
    const out = renderSandboxHelp(sandbox);
    expect(out).toContain("nmap target");
    expect(out).not.toContain("targets");
  });
});

describe("closedReason", () => {
  it("menurut jam server", () => {
    expect(closedReason("open")).toBeNull();
    expect(closedReason("setup")).toContain("belum dimulai");
    expect(closedReason("paused")).toContain("dijeda");
    expect(closedReason("finished")).toContain("selesai");
  });
});

describe("pilihan ganda", () => {
  it("chooseToAnswer memetakan nomor ke teks opsi", () => {
    expect(chooseToAnswer(["a", "b"], "2")).toEqual({ ok: true, answer: "b", no: 2 });
    expect(chooseToAnswer(["a", "b"], "3")).toMatchObject({ ok: false });
    expect(chooseToAnswer(["a", "b"], "0")).toMatchObject({ ok: false });
    expect(chooseToAnswer(["a", "b"], "x")).toMatchObject({ ok: false });
  });
});

function detail(over: Partial<ChallengeDetail> = {}): ChallengeDetail {
  return {
    id: "a",
    title: "Jejak di Server",
    category: "logic",
    difficulty: "easy",
    points: 100,
    description: "",
    instructions: "",
    kind: "text",
    options: [],
    terminal: null,
    attachments: [],
    solved: false,
    pointsAwarded: null,
    solvedAt: null,
    solveRank: null,
    bonusPoints: 0,
    solveCount: 0,
    pointsNow: 100,
    requires: [],
    unlocks: [],
    attempts: 0,
    hints: [],
    ...over,
  };
}

describe("soal aktif", () => {
  it("renderOpened: pilihan ganda bernomor, soal lain meminta flag, soal selesai tidak minta jawaban", () => {
    expect(renderOpened(detail({ kind: "choice", options: ["merah", "biru"] }), 1)).toContain("1) merah");
    expect(renderOpened(detail({ kind: "choice", options: ["merah", "biru"] }), 1)).toContain("choose <no>");
    expect(renderOpened(detail(), 2)).toContain("flag <jawaban>");
    expect(renderOpened(detail({ solved: true, pointsAwarded: 140 }), 2)).toContain("sudah kalian selesaikan");
  });

  it("hint: daftar, isi yang terbuka, konsekuensi sebelum buka, dan urutan", () => {
    const d = detail({
      hints: [
        { level: 1, cost: 0, unlocked: true, costPaid: 0, body: "Lihat folder tersembunyi" },
        { level: 2, cost: 15, unlocked: false, costPaid: null, body: null },
        { level: 3, cost: 25, unlocked: false, costPaid: null, body: null },
      ],
    });
    const list = renderHintList(d);
    expect(list).toContain("Hint 1 [terbuka]");
    expect(list).toContain("Lihat folder tersembunyi");
    expect(list).toContain("Hint 2 [terkunci] -15 poin");
    expect(list).toContain("hint 2");
    expect(renderHintInfo(d, 1)).toContain("Lihat folder tersembunyi");
    const info = renderHintInfo(d, 2);
    expect(info).toContain("15");
    expect(info).toContain("hint 2 yes");
    expect(renderHintInfo(d, 3)).toContain("Buka hint 2 dulu");
    expect(renderHintInfo(d, 9)).toContain("Tidak ada hint 9");
    expect(renderHintList(detail())).toBe("Soal ini tidak punya hint.");
  });
});

function clock(over: Partial<CtfClock> = {}): CtfClock {
  return {
    state: "open",
    rawState: "open",
    startedAt: null,
    elapsedSec: 0,
    totalSec: 7200,
    remainingSec: 3600,
    serverNowMs: 0,
    phase: { id: 1, name: "Warm-up", hintsFree: true, endsInSec: 600 },
    phases: [],
    me: { rank: 2, score: 300, solved: 3 },
    frozen: false,
    frozenAt: null,
    scoring: DEFAULT_SCORING,
    ...over,
  };
}

describe("waktu dan scoreboard", () => {
  it("renderTime: berjalan, dijeda, belum mulai, selesai", () => {
    expect(renderTime(clock(), 60)).toBe("T-minus 59:00 · fase Warm-up (9:00 lagi)");
    expect(renderTime(clock({ state: "paused" }), 60)).toContain("(dijeda)");
    expect(renderTime(clock({ state: "setup" }), 0)).toContain("Belum dimulai");
    expect(renderTime(clock({ state: "finished" }), 0)).toContain("habis");
  });

  it("renderScoreboard: sepuluh teratas dan baris tim sendiri bila di luar", () => {
    const rows: LeaderRow[] = Array.from({ length: 12 }, (_, i) => ({
      rank: i + 1,
      teamId: `t${i}`,
      name: `Tim ${i + 1}`,
      score: 500 - i * 10,
      solved: 3,
      lastAt: null,
      isMe: i === 11,
    }));
    const out = renderScoreboard(rows, false);
    expect(out).toContain("Tim 10");
    expect(out).not.toContain("Tim 11");
    expect(out).toContain("Tim 12  <- kalian");
    expect(renderScoreboard(rows, true)).toContain("BEKU");
    expect(renderScoreboard([], false)).toContain("Belum ada skor");
  });
});
