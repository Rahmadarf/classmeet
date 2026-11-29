import { detectDelimiter, tokenize } from "@/lib/admin/members";
import type { SaveChallengeInput } from "@/lib/schemas/ctf";
import {
  cleanPath,
  DEFAULT_ALLOWED,
  DEFAULT_HOST,
  DEFAULT_START_DIR,
  DEFAULT_USER,
  parseTerminalSpec,
  TERMINAL_COMMAND_NAMES,
  TERMINAL_LIMITS,
  type AdminTerminal,
} from "./terminal";
import {
  CATEGORY_KEYS,
  DEFAULT_POINTS,
  DIFFICULTY_KEYS,
  isAllowedAttachmentUrl,
  KIND_KEYS,
  type CtfCategory,
  type CtfDifficulty,
  type CtfKind,
  type CtfPhaseInfo,
} from "./view";

/**
 * Pengurai CSV bank soal CTF (impor di /admin/ctf/challenges). SATU BARIS = SATU CHALLENGE, baris pertama = judul kolom
 * (urutan kolom bebas, huruf besar/kecil diabaikan). Bentuknya meniru templat "Bank Soal" (kategori, pertanyaan, A-D, kunci,
 * gambar) lalu ditambah kolom khas CTF: tipe, poin, flag, hint, fase.
 *
 *   judul, kategori, kesulitan, poin, tipe, deskripsi, instruksi, A, B, C, D, kunci, flag,
 *   hint1, biaya1, hint2, biaya2, hint3, biaya3, fase, buka, urutan, gambar, keterangan_gambar
 *
 * Pemisah kolom (koma, titik koma, tab) dideteksi otomatis, jadi hasil Download CSV dari Google Sheets / Excel berlokal
 * Indonesia terbaca. Berkas ini murni (tanpa I/O) agar mudah diuji. Database memvalidasi ulang semuanya (`admin_ctf_save_challenge`).
 * Challenge hasil impor selalu berstatus Draft (atau Terbit bila admin memilihnya di dialog).
 */

export const MAX_IMPORT_ROWS = 100;
export const MAX_OPTIONS = 8;
export const MAX_HINTS = 5;

export type ImportIssue = { line: number; level: "error" | "warning"; message: string };
export type ImportParse = {
  /** Baris yang lolos pemeriksaan, siap dikirim (bentuk sama dengan form builder). */
  rows: ParsedChallenge[];
  issues: ImportIssue[];
  delimiter: "," | ";" | "\t";
  /** Jumlah baris data (tidak kosong) yang dibaca, termasuk yang bergalat. */
  dataRows: number;
};
/** `requiresTitles` = isi kolom `prasyarat` (judul challenge lain, dipisah `|`); diselesaikan database sesudah semua baris dibuat. */
export type ParsedChallenge = { line: number; input: SaveChallengeInput; requiresTitles: string[] };

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
/** Judul kolom tanpa spasi, garis bawah, atau tanda hubung: "Keterangan_Gambar" = "keterangan gambar" = "keterangangambar". */
const headKey = (s: string) => norm(s).replace(/[\s_-]+/g, "");

// ---------- kolom ----------
type Field =
  | "title"
  | "category"
  | "difficulty"
  | "points"
  | "kind"
  | "description"
  | "instructions"
  | "key"
  | "flag"
  | "phase"
  | "unlock"
  | "position"
  | "image"
  | "imageLabel"
  | "requires"
  | "files"
  | "allowedCmds"
  | "intro"
  | "startDir";

const FIELD_ALIASES: Record<Field, string[]> = {
  title: ["judul", "title", "namasoal", "namachallenge", "challenge"],
  category: ["kategori", "category"],
  difficulty: ["kesulitan", "difficulty", "level", "tingkat"],
  points: ["poin", "points", "skor", "nilai"],
  kind: ["tipe", "type", "jenis", "tipejawaban"],
  description: ["deskripsi", "description", "pertanyaan", "soal", "isisoal"],
  instructions: ["instruksi", "instructions", "formatjawaban"],
  key: ["kunci", "key", "kuncijawaban"],
  flag: ["flag", "flags", "jawaban", "answer"],
  phase: ["fase", "phase", "babak"],
  unlock: ["buka", "unlock", "kapanterbuka", "terbuka"],
  position: ["urutan", "position", "nomor", "no"],
  image: ["gambar", "image", "lampiran"],
  imageLabel: ["keterangangambar", "ketgambar", "imagelabel", "keteranganlampiran"],
  requires: ["prasyarat", "requires", "syarat", "prerequisite", "prerequisites", "dibukaoleh"],
  // soal terminal
  files: ["berkas", "files", "filesystem", "fs"],
  allowedCmds: ["perintah", "commands", "perintahboleh"],
  intro: ["intro", "pengantar", "banner"],
  startDir: ["mulai", "startdir", "folderawal"],
};

const OPTION_LETTERS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

type ColumnMap = {
  fields: Partial<Record<Field, number>>;
  options: (number | undefined)[];
  hintBody: (number | undefined)[];
  hintCost: (number | undefined)[];
};

function mapColumns(header: string[]): ColumnMap {
  const map: ColumnMap = { fields: {}, options: [], hintBody: [], hintCost: [] };
  header.forEach((raw, i) => {
    const k = headKey(raw);
    if (k === "") return;
    for (const f of Object.keys(FIELD_ALIASES) as Field[]) {
      if (FIELD_ALIASES[f].includes(k) && map.fields[f] === undefined) {
        map.fields[f] = i;
        return;
      }
    }
    const opt = OPTION_LETTERS.indexOf(k.replace(/^(opsi|pilihan)/, "") as (typeof OPTION_LETTERS)[number]);
    if (opt >= 0 && map.options[opt] === undefined) {
      map.options[opt] = i;
      return;
    }
    const hint = /^(?:hint|petunjuk|bantuan)([1-5])$/.exec(k);
    if (hint) {
      map.hintBody[Number(hint[1]) - 1] ??= i;
      return;
    }
    const cost = /^(?:biaya|penalti|cost|poinhint|biayahint|penaltihint)([1-5])$/.exec(k);
    if (cost) map.hintCost[Number(cost[1]) - 1] ??= i;
  });
  return map;
}

// ---------- nilai ----------
const CATEGORY_ALIASES: Record<string, CtfCategory> = {
  logic: "logic",
  logika: "logic",
  "logical reasoning": "logic",
  "penalaran logis": "logic",
  crypto: "crypto",
  kriptografi: "crypto",
  sandi: "crypto",
  decoding: "crypto",
  "cryptography & decoding": "crypto",
  "cryptography and decoding": "crypto",
  observation: "observation",
  observasi: "observation",
  detektif: "observation",
  "observation & detective": "observation",
  "observation and detective": "observation",
  algorithm: "algorithm",
  algoritma: "algorithm",
  "algorithmic thinking": "algorithm",
  "berpikir algoritmik": "algorithm",
  deduction: "deduction",
  deduksi: "deduction",
  "deduction & problem solving": "deduction",
  "deduction and problem solving": "deduction",
  final: "final",
  "final challenge": "final",
};

const DIFFICULTY_ALIASES: Record<string, CtfDifficulty> = {
  easy: "easy",
  mudah: "easy",
  normal: "normal",
  medium: "medium",
  sedang: "medium",
  menengah: "medium",
  hard: "hard",
  sulit: "hard",
  expert: "expert",
  ahli: "expert",
  pakar: "expert",
  final: "final",
};

const KIND_ALIASES: Record<string, CtfKind> = {
  text: "text",
  teks: "text",
  flag: "text",
  number: "number",
  angka: "number",
  choice: "choice",
  "multiple choice": "choice",
  "pilihan ganda": "choice",
  pilihan: "choice",
  sequence: "sequence",
  urutan: "sequence",
  pola: "sequence",
  cipher: "cipher",
  sandi: "cipher",
  decoder: "cipher",
  terminal: "terminal",
  konsol: "terminal",
  shell: "terminal",
  "ketik perintah": "terminal",
};

function parseUnlock(raw: string): "open" | "phase" | null {
  const v = norm(raw);
  if (v === "" || v === "open" || v === "langsung" || v === "mulai" || v === "sejak mulai") return "open";
  if (v === "phase" || v === "fase" || v === "saat fase" || v === "saat fase tiba") return "phase";
  return null;
}

/** "A" -> 0, "b" -> 1, dst. Kunci boleh beberapa huruf dipisah `|`, `,`, atau `/` bila lebih dari satu jawaban diterima. */
function parseKeyLetters(raw: string): number[] | null {
  const parts = raw
    .split(/[|,/;]/)
    .map((s) => norm(s))
    .filter(Boolean);
  if (parts.length === 0) return [];
  const out: number[] = [];
  for (const p of parts) {
    const i = OPTION_LETTERS.indexOf(p as (typeof OPTION_LETTERS)[number]);
    if (i < 0) return null;
    out.push(i);
  }
  return out;
}

function parseInt0(raw: string): number | null {
  const v = raw.trim();
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

// ---------- pengurai ----------
export function parseChallenges(input: string, phases: CtfPhaseInfo[], existingTitles: string[] = []): ImportParse {
  const text = input.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const delimiter = detectDelimiter(text);
  const all = tokenize(text, delimiter).filter((r) => r.cells.some((c) => c.trim() !== ""));
  const issues: ImportIssue[] = [];
  const rows: ParsedChallenge[] = [];

  if (all.length === 0) {
    return { rows, issues: [{ line: 1, level: "error", message: "Berkas kosong." }], delimiter, dataRows: 0 };
  }

  const head = all[0];
  const cols = mapColumns(head.cells);
  const missing: string[] = [];
  if (cols.fields.title === undefined) missing.push("judul");
  if (cols.fields.category === undefined) missing.push("kategori");
  if (cols.fields.difficulty === undefined) missing.push("kesulitan");
  if (missing.length > 0) {
    issues.push({
      line: head.line,
      level: "error",
      message: `Baris pertama harus berisi judul kolom. Kolom wajib yang belum ada: ${missing.join(", ")}. Salin templat Google Sheets (tombol di dialog impor) untuk contohnya.`,
    });
    return { rows, issues, delimiter, dataRows: all.length - 1 };
  }
  if (cols.fields.flag === undefined && cols.fields.key === undefined) {
    issues.push({
      line: head.line,
      level: "error",
      message: "Tidak ada kolom flag (soal isian) maupun kunci (pilihan ganda). Tambahkan salah satunya.",
    });
    return { rows, issues, delimiter, dataRows: all.length - 1 };
  }

  const known = new Set<number>();
  Object.values(cols.fields).forEach((i) => i !== undefined && known.add(i));
  [...cols.options, ...cols.hintBody, ...cols.hintCost].forEach((i) => i !== undefined && known.add(i));
  head.cells.forEach((c, i) => {
    if (c.trim() !== "" && !known.has(i)) {
      issues.push({ line: head.line, level: "warning", message: `Kolom "${c.trim()}" tidak dikenal dan diabaikan.` });
    }
  });

  const phaseByName = new Map(phases.map((p) => [norm(p.name), p]));
  const dataRows = all.slice(1);
  const seenTitles = new Map<string, number>();
  let autoPosition = 0;

  if (dataRows.length === 0) {
    issues.push({ line: head.line, level: "error", message: "Tidak ada baris soal di bawah judul kolom." });
  }
  if (dataRows.length > MAX_IMPORT_ROWS) {
    issues.push({
      line: head.line,
      level: "error",
      message: `Terlalu banyak soal (${dataRows.length}); maksimal ${MAX_IMPORT_ROWS} per impor. Bagi berkas menjadi beberapa bagian.`,
    });
    return { rows, issues, delimiter, dataRows: dataRows.length };
  }

  for (const row of dataRows) {
    const cell = (i: number | undefined) => (i === undefined ? "" : (row.cells[i] ?? "").trim());
    const f = (k: Field) => cell(cols.fields[k]);
    const err = (message: string) => issues.push({ line: row.line, level: "error", message });
    const warn = (message: string) => issues.push({ line: row.line, level: "warning", message });
    const before = issues.length;
    autoPosition++;

    const title = f("title").replace(/\s+/g, " ");
    if (title === "") err("Judul kosong.");
    else if (title.length > 120) err("Judul terlalu panjang (maksimal 120 huruf).");
    const seenKey = title.toLowerCase();
    if (title !== "") {
      const first = seenTitles.get(seenKey);
      if (first !== undefined) err(`Judul "${title}" sudah dipakai di baris ${first}.`);
      else seenTitles.set(seenKey, row.line);
    }

    const category = CATEGORY_ALIASES[norm(f("category"))];
    if (!category) {
      err(`Kategori "${f("category")}" tidak dikenal. Pilihan: ${CATEGORY_KEYS.join(", ")} (atau nama lengkapnya, mis. Logical Reasoning).`);
    }
    const difficulty = DIFFICULTY_ALIASES[norm(f("difficulty"))];
    if (!difficulty) {
      err(`Kesulitan "${f("difficulty")}" tidak dikenal. Pilihan: ${DIFFICULTY_KEYS.join(", ")} (atau mudah, sedang, sulit, ahli).`);
    }

    // pilihan ganda: opsi A..H berurutan tanpa celah
    const options: string[] = [];
    cols.options.forEach((idx, letter) => {
      const v = cell(idx);
      // opsi sesudah celah tetap dihitung agar huruf kunci tidak bergeser; celah dilaporkan di bawah
      if (v !== "") options[letter] = v;
    });
    const optionList = options.filter((o) => o !== undefined);
    let optionGap = false;
    for (let i = 0; i < options.length; i++) if (options[i] === undefined) optionGap = true;

    let kind: CtfKind | null = null;
    const kindRaw = f("kind");
    if (kindRaw !== "") {
      kind = KIND_ALIASES[norm(kindRaw)] ?? null;
      if (!kind) err(`Tipe "${kindRaw}" tidak dikenal. Pilihan: ${KIND_KEYS.join(", ")} (atau teks, angka, pilihan ganda, urutan, sandi).`);
    } else {
      kind = optionList.length >= 2 ? "choice" : "text";
    }

    let flags: string[] = [];
    let finalOptions: string[] = [];
    if (kind === "choice") {
      if (optionGap) err("Opsi pilihan ganda harus berurutan (A, B, C, ... tanpa huruf yang dilewati).");
      if (optionList.length < 2) err("Pilihan ganda butuh minimal 2 opsi (kolom A dan B).");
      if (optionList.some((o) => o.length > 120)) err("Opsi terlalu panjang (maksimal 120 huruf).");
      if (new Set(optionList.map((o) => o.toLowerCase())).size !== optionList.length) err("Ada opsi yang kembar.");
      finalOptions = options.filter((o): o is string => o !== undefined);
      const letters = parseKeyLetters(f("key"));
      if (letters === null) err(`Kunci "${f("key")}" tidak valid. Isi huruf opsi (A, B, C, D).`);
      else if (letters.length === 0) err("Kunci jawaban kosong. Isi huruf opsi yang benar (A, B, C, D).");
      else if (letters.some((i) => options[i] === undefined)) err(`Kunci "${f("key")}" menunjuk opsi yang kosong.`);
      else flags = letters.map((i) => options[i]);
      if (f("flag") !== "") warn("Kolom flag diabaikan untuk pilihan ganda (jawaban benar diambil dari kunci).");
    } else {
      if (optionList.length > 0) warn("Opsi A-D diabaikan karena tipe bukan pilihan ganda.");
      if (f("key") !== "") warn("Kolom kunci diabaikan karena tipe bukan pilihan ganda; pakai kolom flag.");
      flags = f("flag")
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
      if (flags.length === 0) err("Flag kosong. Isi jawaban benar; beberapa variasi dipisah tanda |.");
      if (flags.some((s) => s.length > 200)) err("Flag terlalu panjang (maksimal 200 huruf).");
    }

    let points = DEFAULT_POINTS[difficulty ?? "easy"];
    if (f("points") !== "") {
      const n = parseInt0(f("points"));
      if (n === null || n > 10_000) err(`Poin "${f("points")}" tidak valid (bilangan bulat 0 sampai 10000).`);
      else points = n;
    }

    const description = f("description");
    if (description.length > 8000) err("Deskripsi terlalu panjang (maksimal 8000 huruf).");
    const instructions = f("instructions");
    if (instructions.length > 4000) err("Instruksi terlalu panjang (maksimal 4000 huruf).");

    const hints: { level: number; body: string; cost: number }[] = [];
    for (let i = 0; i < MAX_HINTS; i++) {
      const body = cell(cols.hintBody[i]);
      const costRaw = cell(cols.hintCost[i]);
      if (body === "") {
        if (costRaw !== "") warn(`Biaya hint ${i + 1} diisi tetapi hint ${i + 1} kosong; diabaikan.`);
        continue;
      }
      if (body.length > 1000) err(`Hint ${i + 1} terlalu panjang (maksimal 1000 huruf).`);
      let cost = (i + 1) * 10;
      if (costRaw !== "") {
        const n = parseInt0(costRaw);
        if (n === null || n > 1000) err(`Biaya hint ${i + 1} "${costRaw}" tidak valid (0 sampai 1000).`);
        else cost = n;
      }
      hints.push({ level: i + 1, body, cost });
    }

    let phaseId: number | null = null;
    const phaseRaw = f("phase");
    if (phaseRaw !== "") {
      const p = phaseByName.get(norm(phaseRaw));
      if (!p) err(`Fase "${phaseRaw}" tidak ada. Fase yang tersedia: ${phases.map((x) => x.name).join(", ") || "(belum ada)"}.`);
      else phaseId = p.id;
    }
    const unlock = parseUnlock(f("unlock"));
    if (unlock === null) err(`Kolom buka "${f("unlock")}" tidak dikenal. Isi "langsung" atau "fase", atau kosongkan.`);
    if (unlock === "phase" && phaseId === null && phaseRaw === "") err('Buka "fase" butuh kolom fase terisi.');

    // soal terminal: berkas (format ===), perintah yang diizinkan, intro, folder awal
    let terminal: AdminTerminal | undefined;
    if (kind === "terminal") {
      const filesRaw = f("files");
      if (filesRaw === "") err("Soal terminal butuh kolom berkas (=== /home/ctf/file lalu isinya).");
      const spec = parseTerminalSpec(filesRaw);
      for (const i of spec.issues) err(`Kolom berkas: ${i.message}${i.line > 1 ? ` (baris ${i.line} di dalam sel)` : ""}`);
      let allowed = DEFAULT_ALLOWED;
      const cmdRaw = f("allowedCmds");
      if (cmdRaw !== "") {
        const names = [...new Set(cmdRaw.split(/[|,;]/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
        const unknown = names.filter((n) => !(TERMINAL_COMMAND_NAMES as string[]).includes(n));
        if (unknown.length > 0) err(`Perintah "${unknown.join(", ")}" tidak dikenal. Pilihan: ${TERMINAL_COMMAND_NAMES.join(", ")}.`);
        else allowed = names.sort();
      }
      const startRaw = f("startDir") || DEFAULT_START_DIR;
      const startDir = cleanPath(startRaw);
      if (startDir === null) err(`Folder awal "${startRaw}" tidak sah (path absolut, mis. /home/ctf).`);
      const intro = f("intro");
      if (intro.length > TERMINAL_LIMITS.intro) err(`Intro terlalu panjang (maksimal ${TERMINAL_LIMITS.intro} huruf).`);
      terminal = {
        intro,
        startDir: startDir ?? DEFAULT_START_DIR,
        user: DEFAULT_USER,
        host: DEFAULT_HOST,
        allowed,
        files: spec.files,
        scripts: spec.scripts,
      };
    } else if (f("files") !== "" || f("allowedCmds") !== "" || f("intro") !== "" || f("startDir") !== "") {
      warn("Kolom berkas/perintah/intro/mulai diabaikan karena tipe bukan terminal.");
    }

    // prasyarat: judul challenge lain dipisah `|` (maks 5, tanpa diri sendiri); keberadaan dan siklus diperiksa setelah loop
    const requiresTitles: string[] = [];
    for (const part of f("requires").split("|")) {
      const t = part.replace(/\s+/g, " ").trim();
      if (t !== "" && !requiresTitles.some((x) => titleKey(x) === titleKey(t))) requiresTitles.push(t);
    }
    if (requiresTitles.length > 5) err("Prasyarat maksimal 5 challenge.");
    if (title !== "" && requiresTitles.some((t) => titleKey(t) === titleKey(title))) err("Challenge tidak boleh menjadi prasyarat bagi dirinya sendiri.");

    let position = autoPosition;
    if (f("position") !== "") {
      const n = parseInt0(f("position"));
      if (n === null || n > 1000) err(`Urutan "${f("position")}" tidak valid (0 sampai 1000).`);
      else position = n;
    }

    const attachments: { url: string; label: string }[] = [];
    const imageRaw = f("image");
    if (imageRaw !== "") {
      if (!isAllowedAttachmentUrl(imageRaw)) err("Gambar harus berupa https://... atau /ctf/nama-berkas (berkas di public/ctf/).");
      else attachments.push({ url: imageRaw, label: f("imageLabel").slice(0, 100) });
    }

    if (issues.length > before && issues.slice(before).some((i) => i.level === "error")) continue;
    rows.push({
      line: row.line,
      input: {
        title,
        category: category!,
        difficulty: difficulty!,
        points,
        description,
        instructions,
        kind: kind!,
        options: kind === "choice" ? finalOptions : [],
        attachments,
        phaseId,
        position,
        unlockMode: unlock ?? "open",
        flags,
        hints,
        ...(terminal ? { terminal } : {}),
      },
      requiresTitles,
    });
  }

  checkPrerequisites(rows, seenTitles, existingTitles, issues);

  issues.sort((a, b) => a.line - b.line);
  return { rows, issues, delimiter, dataRows: dataRows.length };
}

/**
 * Periksa kolom `prasyarat` seluruh berkas: judul harus ada (di berkas ini atau sudah ada di sistem) dan prasyarat antar baris di
 * berkas tidak boleh berputar. Siklus yang melibatkan challenge yang sudah ada di sistem diperiksa database.
 */
function checkPrerequisites(
  rows: ParsedChallenge[],
  seenTitles: Map<string, number>,
  existingTitles: string[],
  issues: ImportIssue[],
) {
  const existing = new Set(existingTitles.map(titleKey));
  const inFile = new Map<string, ParsedChallenge>();
  for (const r of rows) inFile.set(titleKey(r.input.title), r);

  for (const r of rows) {
    for (const t of r.requiresTitles) {
      const k = titleKey(t);
      if (!seenTitles.has(k) && !existing.has(k)) {
        issues.push({
          line: r.line,
          level: "error",
          message: `Prasyarat "${t}" tidak ditemukan: tidak ada di berkas ini maupun di daftar challenge.`,
        });
      }
    }
  }

  // siklus antar baris berkas (DFS tiga warna); satu galat per siklus pada baris tempat siklus terdeteksi
  const state = new Map<string, 0 | 1 | 2>();
  const reported = new Set<string>();
  const visit = (key: string, path: string[]) => {
    const row = inFile.get(key);
    if (!row) return;
    state.set(key, 1);
    for (const t of row.requiresTitles) {
      const next = titleKey(t);
      if (!inFile.has(next)) continue;
      if (state.get(next) === 1) {
        const cycle = [...path.slice(path.indexOf(next)), next];
        const sig = [...cycle].sort().join("|");
        if (!reported.has(sig)) {
          reported.add(sig);
          issues.push({
            line: row.line,
            level: "error",
            message: `Prasyarat berputar: ${cycle.map((c) => inFile.get(c)?.input.title ?? c).join(" → ")}.`,
          });
        }
      } else if (state.get(next) === undefined) {
        visit(next, [...path, next]);
      }
    }
    state.set(key, 2);
  };
  for (const key of inFile.keys()) if (state.get(key) === undefined) visit(key, [key]);
}

export const importHasErrors = (r: ImportParse) => r.issues.some((i) => i.level === "error");

/** Kunci pencocokan judul (tanpa membedakan huruf besar/kecil dan spasi ganda), sama dengan yang dipakai database. */
export const titleKey = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

// ---------- templat ----------
/**
 * Templat utama untuk admin: spreadsheet Google dengan dropdown (kategori, kesulitan, tipe, kunci, fase, buka), panduan kolom,
 * dan contoh. Alamat `/copy` membuat Google menawarkan salinan ke Drive pengguna, jadi templat asli tidak ikut terubah.
 * Spreadsheet harus dibagikan "siapa saja yang memiliki link" (Pelihat) agar admin lain bisa membukanya.
 * Nama kolom di sana harus tetap sama dengan `TEMPLATE_HEADER`.
 */
export const TEMPLATE_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1-vPIElT28GsrwcKWS8SOKKmMj83znXP8KPKH4wudIhA/copy";

/**
 * Isi CSV padanan templat (judul kolom + empat contoh). Tidak lagi dipakai UI; dipertahankan sebagai fixture uji yang
 * membuktikan contoh di templat terbaca pengurai tanpa galat.
 */
const needsQuote = (s: string) => /[",;\t\n\r]/.test(s) || s !== s.trim();
const csvCell = (s: string) => (needsQuote(s) ? `"${s.replace(/"/g, '""')}"` : s);

export const TEMPLATE_HEADER = [
  "judul",
  "kategori",
  "kesulitan",
  "poin",
  "tipe",
  "deskripsi",
  "instruksi",
  "A",
  "B",
  "C",
  "D",
  "kunci",
  "flag",
  "hint1",
  "biaya1",
  "hint2",
  "biaya2",
  "hint3",
  "biaya3",
  "fase",
  "buka",
  "urutan",
  "gambar",
  "keterangan_gambar",
  "prasyarat",
  "berkas",
  "perintah",
  "intro",
  "mulai",
] as const;

/** Satu baris contoh: kunci = nama kolom. Kolom yang tidak disebut dikosongkan. */
function templateRow(v: Partial<Record<(typeof TEMPLATE_HEADER)[number], string>>): string {
  return TEMPLATE_HEADER.map((h) => csvCell(v[h] ?? "")).join(",");
}

/**
 * Templat yang diunduh admin: judul kolom + empat contoh (isian, sandi dengan variasi flag, pilihan ganda, final berfase).
 * Nama fase di kolom `fase` harus sama dengan nama fase di Ringkasan CTF. BOM supaya Excel membaca UTF-8.
 */
export function templateCsv(): string {
  return (
    "﻿" +
    [
      TEMPLATE_HEADER.join(","),
      templateRow({
        judul: "Pola Angka",
        kategori: "Logical Reasoning",
        kesulitan: "Easy",
        tipe: "teks",
        deskripsi: "Perhatikan deret berikut: 2, 4, 8, 16, ... Angka apa yang berikutnya?",
        instruksi: "Format jawaban: FLAG{NUMBER_x}",
        flag: "FLAG{NUMBER_32}",
        hint1: "Lihat hubungan tiap angka dengan angka sebelumnya.",
        biaya1: "10",
        hint2: "Setiap suku dikali dua.",
        biaya2: "20",
        fase: "Warm-up",
        urutan: "1",
      }),
      templateRow({
        judul: "Sandi Geser",
        kategori: "Cryptography & Decoding",
        kesulitan: "Normal",
        tipe: "sandi",
        deskripsi: "Pesan berikut digeser 3 huruf (Caesar): KDOR",
        instruksi: "Tulis pesan aslinya sebagai FLAG{KATA}",
        flag: "FLAG{HALO}|HALO",
        hint1: "Geser mundur, bukan maju.",
        fase: "Main Challenge",
        urutan: "1",
      }),
      templateRow({
        judul: "Siapa Pelakunya",
        kategori: "Deduction & Problem Solving",
        kesulitan: "Medium",
        poin: "300",
        tipe: "pilihan ganda",
        deskripsi: "Tiga saksi berbohong, satu jujur. Siapa yang mengambil buku?",
        A: "Andi",
        B: "Budi",
        C: "Citra",
        D: "Dewi",
        kunci: "B",
        hint1: "Mulai dari pernyataan yang saling bertentangan.",
        fase: "Strategy & Special",
        urutan: "1",
      }),
      templateRow({
        judul: "Tantangan Final",
        kategori: "Final Challenge",
        kesulitan: "Final",
        poin: "1000",
        tipe: "teks",
        deskripsi: "Gabungkan petunjuk dari semua soal sebelumnya.",
        instruksi: "Format jawaban: FLAG{...}",
        flag: "FLAG{GABUNGAN}",
        fase: "Final Challenge",
        buka: "fase",
        urutan: "1",
        prasyarat: "Pola Angka|Sandi Geser|Siapa Pelakunya",
      }),
      templateRow({
        judul: "Jejak di Server",
        kategori: "Observation & Detective",
        kesulitan: "Easy",
        tipe: "terminal",
        deskripsi: "Kamu masuk ke server sekolah. Temukan flag yang disembunyikan admin.",
        instruksi: "Tulis flag yang kamu temukan: FLAG{...}",
        flag: "FLAG{TERMINAL_OK}",
        hint1: "Ada folder yang namanya diawali titik.",
        biaya1: "10",
        fase: "Warm-up",
        urutan: "2",
        berkas: [
          "=== /home/ctf/catatan.txt",
          "Petunjuk: admin menyembunyikan sesuatu.",
          "=== /home/ctf/.rahasia/pesan.b64",
          "RkxBR3tURVJNSU5BTF9PS30=",
          "=== $ nmap target :: Pindai port target",
          "22/tcp open ssh",
        ].join("\n"),
        perintah: "ls|cat|cd|pwd|base64",
        intro: "Selamat datang di server sekolah. Ketik help untuk bantuan.",
        mulai: "/home/ctf",
      }),
    ].join("\n") +
    "\n"
  );
}

export const TEMPLATE_FILENAME = "templat-soal-ctf.csv";
