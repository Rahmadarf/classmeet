/**
 * Pewarnaan teks terminal ala terminal sungguhan (prompt hijau/biru, perintah hijau, opsi cyan, string kuning, pipe cyan, galat
 * merah, tag status berwarna). Murni: menghasilkan potongan `{text, tone}` yang dipetakan komponen ke token warna terang proyek
 * (DESIGN.md melarang latar hitam, jadi palet ANSI dipetakan ke warna teks yang kontrasnya cukup di latar terang). Warna bukan
 * satu-satunya penanda: tag seperti [OK], [LOCKED], ACCESS DENIED tetap berupa teks.
 */

export type Tone = "plain" | "dim" | "green" | "red" | "yellow" | "blue" | "cyan";
export type Seg = { text: string; tone: Tone; bold?: boolean };

/** Jenis keluaran yang tata letaknya dikenal (untuk pewarnaan khusus). */
export type OutputKind = "help";

const seg = (text: string, tone: Tone = "plain", bold = false): Seg => ({ text, tone, ...(bold ? { bold: true } : {}) });

/** `user@host:path$` seperti prompt bash: user@host hijau tebal, path biru tebal. */
export function colorizePrompt(prompt: string): Seg[] {
  const m = /^([^@\s]+@[^:\s]+):(.*?)(\$)$/.exec(prompt);
  if (!m) return [seg(prompt, "green", true)];
  return [seg(m[1], "green", true), seg(":"), seg(m[2], "blue", true), seg(m[3])];
}

const CMD_TOKEN = /\s+|\||'[^']*'?|"[^"]*"?|[^\s|'"]+/g;

/**
 * Baris perintah yang diketik: perintah pertama (juga setelah `|`) hijau tebal, opsi `-x` cyan, string berkutip kuning, `|` cyan.
 * Argumen `flag` (jawaban mentah) kuning seluruhnya.
 */
export function colorizeCommand(line: string): Seg[] {
  const f = /^(\s*)(flag)(\s+)([\s\S]*)$/.exec(line);
  if (f) return [...(f[1] ? [seg(f[1])] : []), seg(f[2], "green", true), seg(f[3]), seg(f[4], "yellow")];
  const out: Seg[] = [];
  let expectCmd = true;
  for (const m of line.matchAll(CMD_TOKEN)) {
    const token = m[0];
    if (/^\s+$/.test(token)) out.push(seg(token));
    else if (token === "|") {
      out.push(seg(token, "cyan", true));
      expectCmd = true;
    } else if (expectCmd) {
      out.push(seg(token, "green", true));
      expectCmd = false;
    } else if (/^-[A-Za-z-]/.test(token)) out.push(seg(token, "cyan"));
    else if (/^['"]/.test(token)) out.push(seg(token, "yellow"));
    else out.push(seg(token));
  }
  return out;
}

const INLINE = new RegExp(
  [
    "(\\[OPEN\\])",
    "(\\[SOLVED\\])",
    "(\\[LOCKED\\])",
    "(FIRST BLOOD(?: \\+\\d+)?|FB \\+\\d+)",
    "(\\[ OK \\]|ACCESS GRANTED)",
    "(\\[ !! \\]|ACCESS DENIED)",
    "(\\[(?:motd|feed)\\])",
    "(FLAG\\{[^}\\n]*\\})",
    "(<- kalian)",
  ].join("|"),
  "g",
);
const INLINE_STYLE: [Tone, boolean][] = [
  ["green", true],
  ["blue", true],
  ["red", true],
  ["yellow", true],
  ["green", true],
  ["red", true],
  ["cyan", true],
  ["yellow", true],
  ["yellow", false],
];

function inline(text: string): Seg[] {
  const out: Seg[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(seg(text.slice(last, at)));
    const g = m.findIndex((v, i) => i > 0 && v !== undefined) - 1;
    out.push(seg(m[0], INLINE_STYLE[g][0], INLINE_STYLE[g][1]));
    last = at + m[0].length;
  }
  if (last < text.length) out.push(seg(text.slice(last)));
  return out;
}

const SHELL_ERR = /^(bash|ls|cat|cd|head|tail|grep|wc|find|base64|tr|sort|uniq|rev|echo): /;

/** Baris `help`: judul kuning, sintaks (perintah hijau, argumen cyan), lalu penjelasan redup sesudah celah ≥ 2 spasi. */
function helpLine(line: string): Seg[] {
  if (line.trim() === "") return [seg(line)];
  if (!line.startsWith(" ")) return [seg(line, line.endsWith(":") ? "yellow" : "dim", line.endsWith(":"))];
  const m = /^( {2})(\S.*?)( {2,})(\S.*)$/.exec(line);
  const usage = m ? m[2] : line.trimStart();
  const sp = usage.indexOf(" ");
  const cmd = sp < 0 ? usage : usage.slice(0, sp);
  const args = sp < 0 ? "" : usage.slice(sp);
  return [seg("  "), seg(cmd, "green", true), ...(args ? [seg(args, "cyan")] : []), ...(m ? [seg(m[3]), seg(m[4], "dim")] : [])];
}

/** Satu baris keluaran menjadi potongan berwarna. `plain` mewarisi warna entri (mis. hijau/merah bila entri bernada ok/bad). */
export function colorizeLine(line: string, kind?: OutputKind): Seg[] {
  if (kind === "help") return helpLine(line);
  if (line.startsWith("// ")) return [seg(line, "dim")];
  if (SHELL_ERR.test(line)) return [seg(line, "red")];
  if (/^\s*-> /.test(line)) return [seg(line, "yellow")];
  const status = /^( {2})([A-Za-z][A-Za-z ]*?)( +: )(.*)$/.exec(line);
  if (status) return [seg(status[1]), seg(status[2], "dim"), seg(status[3], "dim"), ...inline(status[4])];
  const target = /^( *)(\d+)(  )(.*)$/.exec(line);
  if (target && /^\[(OPEN|SOLVED|LOCKED)\]/.test(target[4])) return [seg(target[1]), seg(target[2], "blue", true), seg(target[3]), ...inline(target[4])];
  const choice = /^( {2})(\d+\))( .*)$/.exec(line);
  if (choice) return [seg(choice[1]), seg(choice[2], "cyan", true), ...inline(choice[3])];
  const ll = /^([d-][rwx-]{9})( \S+ \S+ +\d+ )(.*)$/.exec(line);
  if (ll) return [seg(ll[1], "dim"), seg(ll[2], "dim"), ll[1][0] === "d" ? seg(ll[3], "blue", true) : seg(ll[3])];
  return inline(line);
}

/** Seluruh keluaran, per baris. */
export function colorizeOutput(text: string, kind?: OutputKind): Seg[][] {
  return text.split("\n").map((l) => colorizeLine(l, kind));
}
