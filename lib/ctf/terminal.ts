/**
 * Tipe soal `terminal` (scripts/sql/ctf.sql, bagian 5): peserta mengetik perintah, database yang menerjemahkan di atas file virtual
 * buatan admin. TIDAK ADA eksekusi shell sungguhan. Berkas ini murni (tanpa I/O): pengurai baris perintah, katalog perintah untuk
 * cue card, dan format teks penulisan berkas oleh admin. Batas di sini sama dengan yang ditegakkan database.
 */

export const TERMINAL_LIMITS = {
  line: 200,
  arg: 120,
  argsPerStage: 12,
  stages: 5,
  output: 3000,
  outputLines: 200,
  files: 60,
  fileChars: 4000,
  totalChars: 40_000,
  depth: 8,
  scripts: 20,
  scriptOutput: 4000,
  cue: 120,
  intro: 500,
} as const;

export const DEFAULT_START_DIR = "/home/ctf";
export const DEFAULT_USER = "ctf";
export const DEFAULT_HOST = "target";

export type TerminalCommandInfo = { name: string; usage: string; desc: string };

/** Katalog perintah bawaan (urutan = urutan tampil di cue card). `clear` ditangani browser, bukan database. */
export const TERMINAL_COMMANDS: TerminalCommandInfo[] = [
  { name: "pwd", usage: "pwd", desc: "Tampilkan folder tempat kamu berada." },
  { name: "cd", usage: "cd <folder>", desc: "Pindah folder. cd .. naik satu tingkat, cd ~ kembali ke folder awal." },
  { name: "ls", usage: "ls [-a] [-l] [folder]", desc: "Daftar isi folder. -a ikut menampilkan yang tersembunyi (diawali titik)." },
  { name: "cat", usage: "cat <file>", desc: "Tampilkan isi file." },
  { name: "head", usage: "head [-n N] <file>", desc: "Tampilkan N baris pertama (bawaan 10)." },
  { name: "tail", usage: "tail [-n N] <file>", desc: "Tampilkan N baris terakhir (bawaan 10)." },
  { name: "grep", usage: "grep [-i] [-n] [-v] [-c] [-r] <pola> <file>", desc: "Cari baris yang cocok dengan pola (regex). -i abaikan huruf besar/kecil, -c hitung, -r cari di folder." },
  { name: "wc", usage: "wc [-l] [-w] [-c] <file>", desc: "Hitung baris (-l), kata (-w), atau huruf (-c)." },
  { name: "echo", usage: "echo <teks>", desc: "Cetak teks. Berguna di depan pipe, mis. echo teks | base64 -d." },
  { name: "base64", usage: "base64 [-d] <file>", desc: "Encode base64. Tambahkan -d untuk decode." },
  { name: "find", usage: "find [folder] -name <pola> [-type f|d]", desc: "Cari file atau folder menurut nama (* dan ? boleh dipakai)." },
  { name: "tr", usage: "tr <himpunan1> <himpunan2>", desc: "Ganti huruf lewat pipe, mis. tr 'A-Za-z' 'N-ZA-Mn-za-m'. tr -d <himpunan> menghapus huruf." },
  { name: "sort", usage: "sort [-r] [-n] [-u] <file>", desc: "Urutkan baris. -r terbalik, -n angka, -u buang yang kembar." },
  { name: "uniq", usage: "uniq [-c] <file>", desc: "Gabungkan baris kembar yang berdekatan. -c menampilkan jumlahnya." },
  { name: "rev", usage: "rev <file>", desc: "Balik urutan huruf tiap baris." },
  { name: "whoami", usage: "whoami", desc: "Tampilkan nama penggunamu." },
  { name: "hostname", usage: "hostname", desc: "Tampilkan nama mesin." },
  { name: "help", usage: "help", desc: "Tampilkan daftar perintah yang diizinkan." },
];

export const TERMINAL_COMMAND_NAMES = TERMINAL_COMMANDS.map((c) => c.name) as [string, ...string[]];
/** Bawaan bila admin tidak memilih perintah (sama dengan database). */
export const DEFAULT_ALLOWED = ["cat", "cd", "grep", "head", "ls", "pwd", "tail"];

export type TerminalFile = { path: string; isDir: boolean; content: string };
export type TerminalScript = { line: string; output: string; cue: string };
export type CueEntry = { cmd: string; desc: string };

/** Bagian publik definisi terminal (config.terminal): dikirim ke peserta. Isi file dan output skrip TIDAK ada di sini. */
export type TerminalConfig = {
  intro: string;
  startDir: string;
  user: string;
  host: string;
  allowed: string[];
  cue: CueEntry[];
};

/** Definisi lengkap untuk admin (builder). */
export type AdminTerminal = {
  intro: string;
  startDir: string;
  user: string;
  host: string;
  allowed: string[];
  files: TerminalFile[];
  scripts: TerminalScript[];
};

export function emptyTerminal(): AdminTerminal {
  return { intro: "", startDir: DEFAULT_START_DIR, user: DEFAULT_USER, host: DEFAULT_HOST, allowed: [...DEFAULT_ALLOWED], files: [], scripts: [] };
}

// ---------------------------------------------------------------- baris perintah

export type CommandStage = { argv: string[] };
export type ParsedCommand =
  | { ok: true; pipeline: CommandStage[]; raw: string }
  | { ok: false; error: string };

const FORBIDDEN: Record<string, string> = {
  ";": "Beberapa perintah dalam satu baris (;) tidak didukung. Jalankan satu per satu, atau sambung dengan pipe (|).",
  "&": "Tanda & tidak didukung di terminal ini. Jalankan perintah satu per satu, atau sambung dengan pipe (|).",
  ">": "Mengalihkan output (>) tidak didukung: sistem file di sini hanya bisa dibaca.",
  "<": "Mengalihkan input (<) tidak didukung. Sebut nama file langsung, mis. cat file.",
  "`": "Substitusi perintah (`...`) tidak didukung.",
};

/**
 * Urai satu baris perintah menjadi pipeline: tahap dipisah `|`, argumen dipisah spasi, kutip tunggal/ganda dan `\` didukung.
 * Menolak `; & > < ` $(`: terminal ini hanya membaca. Mengembalikan pesan galat ramah (ditampilkan sebagai galat shell).
 * Baris kosong menghasilkan pipeline kosong. `raw` = baris dengan spasi dirapikan (untuk mencocokkan perintah skrip).
 */
export function parseCommandLine(line: string): ParsedCommand {
  const text = line.replace(/\r?\n/g, " ").trim();
  if (text === "") return { ok: true, pipeline: [], raw: "" };
  if (text.length > TERMINAL_LIMITS.line) return { ok: false, error: `bash: baris terlalu panjang (maksimal ${TERMINAL_LIMITS.line} huruf)` };

  const stages: string[][] = [[]];
  let cur = "";
  let has = false; // ada token yang sedang dibangun (termasuk string kosong "")
  let quote: "'" | '"' | null = null;

  const push = () => {
    if (has) stages[stages.length - 1].push(cur);
    cur = "";
    has = false;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else cur += c;
      continue;
    }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === "\\" && i + 1 < text.length && /["\\$`]/.test(text[i + 1])) cur += text[++i];
      else if (c === "`") return { ok: false, error: `bash: ${FORBIDDEN["`"]}` };
      else if (c === "$" && text[i + 1] === "(") return { ok: false, error: "bash: Substitusi perintah $(...) tidak didukung." };
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      has = true;
    } else if (c === "\\") {
      if (i + 1 >= text.length) return { ok: false, error: "bash: tanda \\ di akhir baris" };
      cur += text[++i];
      has = true;
    } else if (/\s/.test(c)) {
      push();
    } else if (c === "|") {
      if (text[i + 1] === "|") return { ok: false, error: "bash: || tidak didukung. Pakai satu | untuk pipe." };
      push();
      if (stages[stages.length - 1].length === 0) return { ok: false, error: "bash: syntax error near unexpected token `|'" };
      stages.push([]);
    } else if (FORBIDDEN[c]) {
      return { ok: false, error: `bash: ${FORBIDDEN[c]}` };
    } else if (c === "$" && (text[i + 1] === "(" || text[i + 1] === "{")) {
      return { ok: false, error: "bash: Substitusi perintah dan variabel $(...) / ${...} tidak didukung." };
    } else {
      cur += c;
      has = true;
    }
  }
  if (quote) return { ok: false, error: "bash: tanda kutip belum ditutup" };
  push();
  if (stages[stages.length - 1].length === 0) return { ok: false, error: "bash: syntax error: perintah kosong setelah |" };
  if (stages.length > TERMINAL_LIMITS.stages) return { ok: false, error: `bash: terlalu banyak pipe (maksimal ${TERMINAL_LIMITS.stages} perintah)` };
  for (const st of stages) {
    if (st.length > TERMINAL_LIMITS.argsPerStage) return { ok: false, error: `bash: terlalu banyak argumen (maksimal ${TERMINAL_LIMITS.argsPerStage})` };
    if (st.some((a) => a.length > TERMINAL_LIMITS.arg)) return { ok: false, error: `bash: argumen terlalu panjang (maksimal ${TERMINAL_LIMITS.arg} huruf)` };
  }
  return { ok: true, pipeline: stages.map((argv) => ({ argv })), raw: text.replace(/\s+/g, " ") };
}

// ---------------------------------------------------------------- cue card dan prompt

/** Cue card: perintah bawaan yang diizinkan (urutan katalog) lalu perintah skrip yang punya keterangan. */
export function buildCue(config: Pick<TerminalConfig, "allowed" | "cue">): CueEntry[] {
  const allowed = new Set(config.allowed);
  const builtin = TERMINAL_COMMANDS.filter((c) => allowed.has(c.name)).map((c) => ({ cmd: c.usage, desc: c.desc }));
  return [...builtin, ...config.cue];
}

/** Prompt gaya shell: `user@host:~$` di folder awal, `user@host:~/sub$` di bawahnya, selain itu path penuh. */
export function terminalPrompt(user: string, host: string, cwd: string, startDir: string): string {
  let where = cwd;
  if (cwd === startDir) where = "~";
  else if (startDir !== "/" && cwd.startsWith(startDir + "/")) where = "~" + cwd.slice(startDir.length);
  return `${user}@${host}:${where}$`;
}

// ---------------------------------------------------------------- format penulisan admin

export type SpecIssue = { line: number; message: string };
export type ParsedSpec = { files: TerminalFile[]; scripts: TerminalScript[]; issues: SpecIssue[] };

/** Path admin yang sah (absolut, tanpa ..): dirapikan, atau null. Sama dengan `ctf_term_clean_path` di database. */
export function cleanPath(p: string): string | null {
  if (p.length > 200 || !/^\/[A-Za-z0-9._ /-]*$/.test(p)) return null;
  const out: string[] = [];
  for (const s of p.split("/")) {
    if (s === "" || s === ".") continue;
    if (s === ".." || s.trim() !== s) return null;
    out.push(s);
  }
  if (out.length > TERMINAL_LIMITS.depth) return null;
  return "/" + out.join("/");
}

/**
 * Format teks penulisan berkas dan perintah skrip (builder dan kolom CSV `berkas`):
 *
 *   === /home/ctf/catatan.txt          file; isi sampai header berikutnya
 *   === /home/ctf/.rahasia/            folder kosong (akhiran /)
 *   === $ nmap target :: Pindai port   perintah skrip + keterangan cue card (opsional)
 *
 * Folder induk dibuat otomatis oleh database. Baris kosong atau diawali # sebelum header pertama diabaikan.
 */
export function parseTerminalSpec(text: string): ParsedSpec {
  const files: TerminalFile[] = [];
  const scripts: TerminalScript[] = [];
  const issues: SpecIssue[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");

  type Block = { kind: "file" | "dir" | "script"; key: string; cue: string; line: number; body: string[] };
  const blocks: Block[] = [];
  let cur: Block | null = null;

  lines.forEach((raw, idx) => {
    const n = idx + 1;
    const m = /^===\s+(.*)$/.exec(raw);
    if (m) {
      const head = m[1].trim();
      if (head.startsWith("$")) {
        const rest = head.slice(1).trim();
        const at = rest.indexOf(" :: ");
        const line = (at >= 0 ? rest.slice(0, at) : rest).replace(/\s+/g, " ").trim();
        const cue = (at >= 0 ? rest.slice(at + 4) : "").trim();
        cur = { kind: "script", key: line, cue, line: n, body: [] };
      } else {
        const isDir = head.length > 1 && head.endsWith("/");
        cur = { kind: isDir ? "dir" : "file", key: head, cue: "", line: n, body: [] };
      }
      blocks.push(cur);
      return;
    }
    if (cur) cur.body.push(raw);
    else if (raw.trim() !== "" && !raw.trim().startsWith("#")) issues.push({ line: n, message: "Teks di luar berkas. Mulai dengan === /path/file atau === $ perintah." });
  });

  const seenPaths = new Set<string>();
  const seenScripts = new Set<string>();
  let total = 0;
  for (const b of blocks) {
    const content = b.body.join("\n").replace(/\n+$/, "");
    if (b.kind === "script") {
      if (b.key === "") issues.push({ line: b.line, message: "Perintah skrip kosong (=== $ perintah)." });
      else if (b.key.length > TERMINAL_LIMITS.line) issues.push({ line: b.line, message: `Perintah skrip terlalu panjang (maksimal ${TERMINAL_LIMITS.line} huruf).` });
      else if (seenScripts.has(b.key)) issues.push({ line: b.line, message: `Perintah skrip "${b.key}" kembar.` });
      else if (content.length > TERMINAL_LIMITS.scriptOutput) issues.push({ line: b.line, message: `Output skrip terlalu panjang (maksimal ${TERMINAL_LIMITS.scriptOutput} huruf).` });
      else if (b.cue.length > TERMINAL_LIMITS.cue) issues.push({ line: b.line, message: `Keterangan cue terlalu panjang (maksimal ${TERMINAL_LIMITS.cue} huruf).` });
      else {
        seenScripts.add(b.key);
        scripts.push({ line: b.key, output: content, cue: b.cue });
      }
      continue;
    }
    const path = cleanPath(b.key);
    if (path === null) {
      issues.push({ line: b.line, message: `Path "${b.key}" tidak sah. Harus diawali /, tanpa .., huruf/angka/. _ - dan spasi, maksimal ${TERMINAL_LIMITS.depth} tingkat.` });
      continue;
    }
    if (seenPaths.has(path)) {
      issues.push({ line: b.line, message: `Path "${path}" kembar.` });
      continue;
    }
    if (b.kind === "dir") {
      if (content.trim() !== "") issues.push({ line: b.line, message: "Folder (akhiran /) tidak boleh punya isi." });
      seenPaths.add(path);
      files.push({ path, isDir: true, content: "" });
      continue;
    }
    if (content.length > TERMINAL_LIMITS.fileChars) {
      issues.push({ line: b.line, message: `Isi "${path}" terlalu panjang (maksimal ${TERMINAL_LIMITS.fileChars} huruf).` });
      continue;
    }
    total += content.length;
    seenPaths.add(path);
    files.push({ path, isDir: false, content });
  }

  if (files.filter((f) => !f.isDir).length > TERMINAL_LIMITS.files) issues.push({ line: 1, message: `Terlalu banyak file (maksimal ${TERMINAL_LIMITS.files}).` });
  if (total > TERMINAL_LIMITS.totalChars) issues.push({ line: 1, message: `Total isi file terlalu besar (maksimal ${TERMINAL_LIMITS.totalChars} huruf).` });
  if (scripts.length > TERMINAL_LIMITS.scripts) issues.push({ line: 1, message: `Terlalu banyak perintah skrip (maksimal ${TERMINAL_LIMITS.scripts}).` });

  // file tidak boleh dipakai sebagai folder (mis. /a dan /a/b)
  const fileSet = new Set(files.filter((f) => !f.isDir).map((f) => f.path));
  for (const f of files) {
    const parts = f.path.split("/").filter(Boolean);
    for (let i = 1; i < parts.length; i++) {
      const parent = "/" + parts.slice(0, i).join("/");
      if (fileSet.has(parent)) issues.push({ line: 1, message: `"${parent}" adalah file, tetapi dipakai sebagai folder oleh "${f.path}".` });
    }
  }
  return { files, scripts, issues };
}

/** Kebalikan `parseTerminalSpec` untuk memuat definisi tersimpan ke textarea (folder yang hanya induk tidak ditulis). */
export function formatTerminalSpec(files: TerminalFile[], scripts: TerminalScript[]): string {
  const all = files.map((f) => f.path);
  const hasChild = (dir: string) => all.some((p) => p !== dir && p.startsWith(dir === "/" ? "/" : dir + "/"));
  const out: string[] = [];
  for (const f of files) {
    if (f.path === "/") continue;
    if (f.isDir) {
      if (!hasChild(f.path)) out.push(`=== ${f.path}/`);
    } else {
      out.push(`=== ${f.path}`, f.content);
    }
  }
  for (const s of scripts) {
    out.push(`=== $ ${s.line}${s.cue ? ` :: ${s.cue}` : ""}`, s.output);
  }
  return out.join("\n");
}

/** Pohon sederhana untuk ringkasan di builder: path folder diakhiri `/`, urut abjad. */
export function specTree(files: TerminalFile[]): string[] {
  return files
    .filter((f) => f.path !== "/")
    .map((f) => (f.isDir ? `${f.path}/` : f.path))
    .sort((a, b) => a.localeCompare(b));
}
