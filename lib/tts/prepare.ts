/**
 * Menyiapkan teks berita untuk dibacakan mesin TTS (edge-tts, suara Indonesia). Murni (tanpa I/O), dipakai server (`app/api/tts/news/[id]/route.ts`) dan diuji.
 *
 * Isi berita sudah teks biasa (docs/06) dan umumnya menulis angka dengan huruf; ini hanya merapikan yang masih berupa angka/simbol supaya tidak dieja
 * aneh: "Rp 1.250.000" → "satu juta dua ratus lima puluh ribu rupiah", "12,5%" → "dua belas koma lima persen", singkatan umum, tanda kutip.
 * Hasilnya dipecah jadi beberapa BAGIAN pendek (judul, lalu paragraf per paragraf): bagian pertama bisa mulai diputar sebelum sisanya selesai disintesis.
 */
import { paragraphsOf } from "@/lib/team/news-text";

/** Panjang maksimum satu bagian (karakter). Paragraf yang lebih panjang dipecah di batas kalimat. */
export const MAX_PART_CHARS = 600;
/** Batas total isi yang dibacakan; sisanya dipotong di batas kalimat (berita normal jauh di bawah ini). */
export const MAX_SPEECH_CHARS = 4000;

const SATUAN = [
  "nol",
  "satu",
  "dua",
  "tiga",
  "empat",
  "lima",
  "enam",
  "tujuh",
  "delapan",
  "sembilan",
  "sepuluh",
  "sebelas",
];
const SKALA: [number, string][] = [
  [1e12, "triliun"],
  [1e9, "miliar"],
  [1e6, "juta"],
  [1e3, "ribu"],
];

/** Bilangan bulat tak negatif → kata (kaidah Indonesia: "seratus", "seribu", "sebelas"). Di atas 999 triliun dibacakan per angka. */
export function terbilang(n: number): string {
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return String(n);
  if (n >= 1e15)
    return String(n)
      .split("")
      .map((d) => SATUAN[Number(d)])
      .join(" ");
  if (n <= 11) return SATUAN[n];
  if (n < 20) return `${SATUAN[n - 10]} belas`;
  if (n < 100) return `${SATUAN[Math.floor(n / 10)]} puluh${n % 10 ? ` ${SATUAN[n % 10]}` : ""}`;
  if (n < 200) return `seratus${n % 100 ? ` ${terbilang(n % 100)}` : ""}`;
  if (n < 1000) return `${SATUAN[Math.floor(n / 100)]} ratus${n % 100 ? ` ${terbilang(n % 100)}` : ""}`;
  if (n < 2000) return `seribu${n % 1000 ? ` ${terbilang(n % 1000)}` : ""}`;
  for (const [unit, name] of SKALA) {
    if (n >= unit) {
      const head = Math.floor(n / unit);
      const rest = n % unit;
      return `${terbilang(head)} ${name}${rest ? ` ${terbilang(rest)}` : ""}`;
    }
  }
  return String(n);
}

/** "12,5" → "dua belas koma lima"; pecahan dibaca per angka ("0,05" → "nol koma nol lima"). */
function desimal(whole: string, frac: string): string {
  return `${terbilang(Number(whole))} koma ${frac
    .split("")
    .map((d) => SATUAN[Number(d)])
    .join(" ")}`;
}

/** Angka dengan titik ribuan ("1.250.000") atau tanpa; null bila bukan angka yang dikenal. */
function bacaAngka(raw: string): string | null {
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/.exec(raw);
  if (!m) return null;
  const whole = m[1].replace(/\./g, "");
  if (whole.length > 15) return null;
  return m[2] ? desimal(whole, m[2]) : terbilang(Number(whole));
}

const NUM = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?`;
const RUPIAH = new RegExp(String.raw`\bRp\.?\s?(${NUM})(?:\s?(juta|miliar|ribu|triliun))?`, "gi");
const PERSEN = new RegExp(String.raw`(${NUM})\s?%`, "g");
const ANGKA = new RegExp(String.raw`(?<![\w.,])(${NUM})(?![\w]|[.,]\d)`, "g");

/** Singkatan yang dibaca terpisah huruf atau dengan kata penuh. Kunci cocok utuh (batas kata). */
const SINGKATAN: Record<string, string> = {
  WIB: "W I B",
  LNG: "L N G",
  BBM: "B B M",
  IHAI: "I H A I",
  IKC: "I K C",
  PLN: "P L N",
  CPO: "C P O",
  AI: "A I",
  "dkk.": "dan kawan-kawan",
  "dsb.": "dan seterusnya",
  "dll.": "dan lain-lain",
  yg: "yang",
  dgn: "dengan",
};

/** Satu paragraf/judul → teks siap ucap (satu baris). */
export function normalizeForSpeech(input: string): string {
  let t = input
    // Tanda kutip tipografis dan lurus: dibuang (jeda sudah ada di tanda baca lain).
    .replace(/[“”"«»]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, ", ")
    .replace(/\s*&\s*/g, " dan ")
    .replace(/\s+/g, " ")
    .trim();

  t = t.replace(RUPIAH, (_m, num: string, skala?: string) => {
    const kata = bacaAngka(num);
    if (!kata) return _m;
    return `${kata}${skala ? ` ${skala.toLowerCase()}` : ""} rupiah`;
  });
  t = t.replace(PERSEN, (m, num: string) => {
    const kata = bacaAngka(num);
    return kata ? `${kata} persen` : m;
  });
  t = t.replace(ANGKA, (m, num: string) => bacaAngka(num) ?? m);

  for (const [from, to] of Object.entries(SINGKATAN)) {
    const esc = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp(String.raw`(?<![\p{L}\d])${esc}(?![\p{L}\d])`, "gu"), to);
  }
  return t
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Pecah teks di batas kalimat jadi potongan ≤ `max` karakter (kalimat tunggal yang kepanjangan dipotong di spasi). */
export function splitSentences(text: string, max = MAX_PART_CHARS): string[] {
  const sentences = text
    .match(/[^.!?]+(?:[.!?]+|$)/g)
    ?.map((s) => s.trim())
    .filter(Boolean) ?? [text];
  const out: string[] = [];
  let cur = "";
  const push = () => {
    if (cur) out.push(cur);
    cur = "";
  };
  for (let s of sentences) {
    while (s.length > max) {
      const cut = s.lastIndexOf(" ", max);
      const at = cut > max / 2 ? cut : max;
      push();
      out.push(s.slice(0, at).trim());
      s = s.slice(at).trim();
    }
    if (cur && cur.length + 1 + s.length > max) push();
    cur = cur ? `${cur} ${s}` : s;
  }
  push();
  return out;
}

/** Pastikan ada tanda baca di ujung supaya mesin memberi jeda akhir kalimat. */
const withStop = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

/**
 * Bagian-bagian yang dibacakan untuk satu berita: [pembuka + judul, paragraf 1…n]. Isi dibatasi `MAX_SPEECH_CHARS`.
 * Kosong bila judul dan isi sama-sama kosong (tidak ada yang dibacakan).
 */
export function speechParts(title: string, body: string): string[] {
  const head = normalizeForSpeech(title);
  const parts: string[] = [];
  if (head) parts.push(withStop(`Berita terbaru. ${head}`));
  let used = parts.join(" ").length;
  for (const p of paragraphsOf(body)) {
    const text = normalizeForSpeech(p);
    if (!text) continue;
    for (const chunk of splitSentences(text)) {
      if (used + chunk.length > MAX_SPEECH_CHARS) return parts;
      parts.push(withStop(chunk));
      used += chunk.length;
    }
  }
  return parts;
}
