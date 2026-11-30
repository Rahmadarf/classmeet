/**
 * Pengurai impor berita dari spreadsheet (CSV; halaman /admin/news, tombol "Impor berita"). Satu baris = satu berita.
 *
 *   judul | isi | efek | event | aset_event | nilai_event | analisa_1 | analisa_2 | analisa_3 | analisa_4
 *
 *   efek        aset yang harganya berubah, satu kolom: `CV +10,8; GA -11,2; MI +3` (kode aset, tanda + atau −, persen).
 *               Titik atau koma desimal sama-sama terbaca; pemisah antar aset bebas (`;`, koma, baris baru, `·`, `|`).
 *   event       kosong, `Dividen`, `Suspensi`, atau `Bangkrut` (satu event per berita).
 *   aset_event  kode aset yang kena event.
 *   nilai_event dividen: persen dari harga (0,1-10); suspensi: menit (1-30); bangkrut: persen sisa harga (0-50).
 *   analisa_1..analisa_4 (WAJIB) laporan Analisa Pasar yang dibeli pemain: 4 paragraf (ringkasan, ciri naik, ciri turun, catatan).
 *               Dipakai apa adanya (tidak dibuat otomatis; `{waktu}` diganti perkiraan sisa waktu saat dibeli). Kebenaran
 *               isinya tanggung jawab penulis.
 *
 * Murni (tanpa I/O) supaya mudah diuji. Aturan di sini sama dengan database (`check_news_effects`, `admin_set_news_event`,
 * `admin_set_news_bankruptcy`) agar admin langsung tahu salahnya; database tetap memvalidasi ulang saat impor.
 * Pemisah kolom (koma, titik koma, tab) dideteksi otomatis, jadi Download CSV dari Google Sheets atau Excel berlokal Indonesia terbaca.
 */
import { detectDelimiter, tokenize } from "@/lib/admin/members";

export const MAX_NEWS_ROWS = 1000;
export const MAX_TITLE_LEN = 200;
export const MAX_BODY_LEN = 6000;
export const MAX_ANALYSIS_LEN = 1500;
/** Jumlah berita per panggilan ke server (database membatasi 100; ukuran isi dijaga di bawah batas server action). */
export const IMPORT_CHUNK = 25;

export type NewsEventKind = "dividend" | "suspend" | "bankrupt";
export type NewsKind = "price" | NewsEventKind;

export type ParsedNews = {
  line: number;
  title: string;
  body: string;
  /** Persen dalam basis poin (100 bps = 1 %), bertanda. */
  effects: { symbol: string; pct_bps: number }[];
  /** `amount`: dividen = bps harga, suspensi = menit, bangkrut = bps likuidasi (sisa harga). */
  event: { kind: NewsEventKind; symbol: string; amount: number } | null;
  kind: NewsKind;
  /** 4 paragraf laporan Analisa Pasar tulisan penulis berita (kolom analisa_1..4). */
  analysis: string[];
};

export type NewsIssue = { line: number; level: "error" | "warning"; message: string };

/** Aturan yang berlaku (dibaca dari database saat dialog dibuka). */
export type NewsImportRules = {
  /** Kode aset aktif → nama. */
  assets: Record<string, string>;
  minAssets: number;
  maxAssets: number;
  /** Batas efek per aset (bps), mis. 1500 = ±15 %. */
  maxEffectBps: number;
  /** Judul yang sudah ada di kumpulan (dilewati bila bukan mode Ganti). */
  existingTitles: string[];
  /** Kode aset yang SUDAH dipasang bangkrut di berita lain (diabaikan pada mode Ganti: kumpulan lama dihapus). */
  bankruptSymbols: string[];
  replace: boolean;
};

export type NewsImportParse = {
  /** Berita yang akan dikirim (tanpa yang dilewati karena judulnya sudah ada). */
  items: ParsedNews[];
  issues: NewsIssue[];
  delimiter: "," | ";" | "\t";
  /** Baris data (tidak kosong) yang dibaca, termasuk yang bergalat atau dilewati. */
  dataRows: number;
  /** Judul sudah ada di kumpulan, jadi dilewati. */
  skipped: number;
  counts: Record<NewsKind, number>;
};

export const hasNewsErrors = (r: NewsImportParse) => r.issues.some((i) => i.level === "error");

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
export const titleKey = (s: string) => tidy(s).toLowerCase();

// ---------- kolom ----------
type Field =
  | "title"
  | "body"
  | "effects"
  | "event"
  | "eventAsset"
  | "eventValue"
  | "analysis1"
  | "analysis2"
  | "analysis3"
  | "analysis4";
const ANALYSIS_FIELDS = ["analysis1", "analysis2", "analysis3", "analysis4"] as const;
const ALIASES: Record<Field, string[]> = {
  title: ["judul", "title", "judul berita"],
  body: ["isi", "isi berita", "body", "berita"],
  effects: ["efek", "efek harga", "aset berubah", "effects"],
  event: ["event", "jenis event"],
  eventAsset: ["aset_event", "aset event", "asset_event"],
  eventValue: ["nilai_event", "nilai event", "event_value"],
  analysis1: ["analisa_1", "analisa 1", "analisa1", "analisis_1", "analysis_1"],
  analysis2: ["analisa_2", "analisa 2", "analisa2", "analisis_2", "analysis_2"],
  analysis3: ["analisa_3", "analisa 3", "analisa3", "analisis_3", "analysis_3"],
  analysis4: ["analisa_4", "analisa 4", "analisa4", "analisis_4", "analysis_4"],
};
const norm = (s: string) => tidy(s).toLowerCase();

function mapColumns(head: string[]): { fields: Partial<Record<Field, number>>; unknown: string[] } {
  const fields: Partial<Record<Field, number>> = {};
  const unknown: string[] = [];
  head.forEach((raw, i) => {
    const h = norm(raw);
    if (h === "") return;
    const f = (Object.keys(ALIASES) as Field[]).find((k) => ALIASES[k].includes(h));
    if (f && fields[f] === undefined) fields[f] = i;
    else unknown.push(raw.trim());
  });
  return { fields, unknown };
}

// ---------- efek ----------
const SIGN_PCT = /([A-Za-z]{2,8})\s*([+\-−–])\s*(\d+(?:[.,]\d+)?)\s*%?/g;
const NO_SIGN = /\b([A-Za-z]{2,8})\s+(\d+(?:[.,]\d+)?)\s*%?(?![\d.,])/;

/** `"10,8"` atau `"10.8"` → 10.8; null bila bukan angka. */
export function parseNumber(raw: string): number | null {
  const v = raw.trim().replace("%", "").trim();
  if (!/^\d+(?:[.,]\d+)?$/.test(v)) return null;
  return Number(v.replace(",", "."));
}

export type ParsedEffects = {
  effects: { symbol: string; pct: number }[];
  leftover: string;
  unsigned: string | null;
};

/** Urai satu sel efek menjadi pasangan (kode, persen bertanda); sisa teks yang tidak terbaca dikembalikan. */
export function parseEffectCell(cell: string): ParsedEffects {
  const effects: { symbol: string; pct: number }[] = [];
  for (const m of cell.matchAll(SIGN_PCT)) {
    const n = Number(m[3].replace(",", "."));
    effects.push({ symbol: m[1].toUpperCase(), pct: m[2] === "+" ? n : -n });
  }
  const leftover = cell
    .replace(SIGN_PCT, " ")
    .replace(/[;,|·•\n\r\t ]+/g, " ")
    .trim();
  const unsigned = leftover === "" ? null : (NO_SIGN.exec(leftover)?.[1]?.toUpperCase() ?? null);
  return { effects, leftover, unsigned };
}

const EVENT_NAMES: Record<string, NewsEventKind> = {
  dividen: "dividend",
  dividend: "dividend",
  suspensi: "suspend",
  suspend: "suspend",
  suspense: "suspend",
  bangkrut: "bankrupt",
  bankrupt: "bankrupt",
  kebangkrutan: "bankrupt",
};

export const EVENT_LABEL: Record<NewsEventKind, string> = {
  dividend: "Dividen",
  suspend: "Suspensi",
  bankrupt: "Bangkrut",
};
export const KIND_LABEL: Record<NewsKind, string> = { price: "Harga saja", ...EVENT_LABEL };

// ---------- pengurai ----------
export function parseNews(input: string, rules: NewsImportRules): NewsImportParse {
  const text = input.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  // Pemisah dideteksi dari BARIS JUDUL saja: sel efek memuat koma desimal dan titik koma, jadi hasil salin dari spreadsheet (tab)
  // salah terbaca sebagai CSV bila seluruh isi dihitung.
  const delimiter = detectDelimiter(text.split("\n", 1)[0] ?? "");
  const all = tokenize(text, delimiter).filter((r) => r.cells.some((c) => c.trim() !== ""));
  const issues: NewsIssue[] = [];
  const items: ParsedNews[] = [];
  const counts: Record<NewsKind, number> = { price: 0, dividend: 0, suspend: 0, bankrupt: 0 };
  const done = (dataRows: number, skipped = 0): NewsImportParse => ({
    items,
    issues,
    delimiter,
    dataRows,
    skipped,
    counts,
  });

  if (all.length === 0) {
    issues.push({ line: 1, level: "error", message: "Berkas kosong." });
    return done(0);
  }
  const head = all[0];
  const { fields, unknown } = mapColumns(head.cells);
  const missing = (["title", "body", "effects", ...ANALYSIS_FIELDS] as Field[])
    .filter((f) => fields[f] === undefined)
    .map((f) => ALIASES[f][0]);
  if (missing.length > 0) {
    issues.push({
      line: head.line,
      level: "error",
      message: `Baris pertama harus berisi judul kolom. Kolom wajib yang belum ada: ${missing.join(", ")}. Salin templat Google Sheets (tombol di dialog impor) untuk contohnya.`,
    });
    return done(all.length - 1);
  }
  for (const u of unknown)
    issues.push({ line: head.line, level: "warning", message: `Kolom "${u}" tidak dikenal dan diabaikan.` });

  const rows = all.slice(1);
  if (rows.length > MAX_NEWS_ROWS) {
    issues.push({
      line: rows[MAX_NEWS_ROWS].line,
      level: "error",
      message: `Terlalu banyak berita (${rows.length}); maksimal ${MAX_NEWS_ROWS} per impor. Bagi berkas menjadi beberapa bagian.`,
    });
    return done(rows.length);
  }

  const cell = (cells: string[], f: Field) => (fields[f] === undefined ? "" : (cells[fields[f]!] ?? ""));
  const existing = new Set(rules.existingTitles.map(titleKey));
  const seenTitle = new Map<string, number>();
  const bankrupt = new Map<string, number>(); // kode → baris berita bangkrut di berkas ini
  const preBankrupt = new Set(rules.replace ? [] : rules.bankruptSymbols.map((s) => s.toUpperCase()));
  let skipped = 0;
  let noClock = 0;
  let noClockLine: number | null = null;

  for (const row of rows) {
    const err = (message: string) => issues.push({ line: row.line, level: "error", message });
    let bad = false;
    const fail = (message: string) => {
      err(message);
      bad = true;
    };

    const title = tidy(cell(row.cells, "title"));
    const body = cell(row.cells, "body")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .trim();
    if (title === "") {
      fail("Judul kosong.");
      continue;
    }
    if (title.length > MAX_TITLE_LEN) fail(`Judul terlalu panjang (maksimal ${MAX_TITLE_LEN} huruf).`);
    if (body === "") fail("Isi berita kosong.");
    else if (body.length > MAX_BODY_LEN) fail(`Isi berita terlalu panjang (maksimal ${MAX_BODY_LEN} huruf).`);

    const key = titleKey(title);
    const dupLine = seenTitle.get(key);
    if (dupLine !== undefined) fail(`Judul "${title}" sama dengan berita di baris ${dupLine}.`);
    else seenTitle.set(key, row.line);

    // efek
    const { effects: raw, leftover, unsigned } = parseEffectCell(cell(row.cells, "effects"));
    if (unsigned)
      fail(`Efek ${unsigned} perlu tanda + atau − di depan persen, mis. ${unsigned} +5 atau ${unsigned} -5.`);
    else if (leftover !== "")
      fail(`Bagian efek tidak terbaca: "${leftover}". Tulis seperti "CV +10,8; GA -11,2".`);
    const effects: ParsedNews["effects"] = [];
    const seenSym = new Set<string>();
    for (const e of raw) {
      if (!(e.symbol in rules.assets)) {
        fail(`Kode aset "${e.symbol}" tidak ada. Lihat tab Aset di templat.`);
        continue;
      }
      if (seenSym.has(e.symbol)) {
        fail(`Aset ${e.symbol} muncul dua kali di efek.`);
        continue;
      }
      seenSym.add(e.symbol);
      const bps = Math.round(e.pct * 100);
      if (bps === 0) fail(`Efek ${e.symbol} tidak boleh 0.`);
      else if (Math.abs(bps) > rules.maxEffectBps)
        fail(`Efek ${e.symbol} ${e.pct} % melebihi batas ±${rules.maxEffectBps / 100} %.`);
      effects.push({ symbol: e.symbol, pct_bps: bps });
    }
    if (
      !unsigned &&
      leftover === "" &&
      (effects.length < rules.minAssets || effects.length > rules.maxAssets)
    )
      fail(`Jumlah aset yang berubah ${effects.length}; harus ${rules.minAssets}-${rules.maxAssets}.`);

    // event
    const eventRaw = norm(cell(row.cells, "event"));
    const evAssetRaw = tidy(cell(row.cells, "eventAsset")).toUpperCase();
    const evValueRaw = tidy(cell(row.cells, "eventValue"));
    let event: ParsedNews["event"] = null;
    if (eventRaw === "") {
      if (evAssetRaw !== "" || evValueRaw !== "")
        fail("Aset atau nilai event diisi tetapi jenis event kosong (Dividen, Suspensi, atau Bangkrut).");
    } else {
      const kind = EVENT_NAMES[eventRaw];
      if (!kind)
        fail(
          `Jenis event "${cell(row.cells, "event").trim()}" tidak dikenal. Isi Dividen, Suspensi, atau Bangkrut.`,
        );
      else if (evAssetRaw === "") fail("Aset event kosong.");
      else if (!(evAssetRaw in rules.assets)) fail(`Kode aset event "${evAssetRaw}" tidak ada.`);
      else {
        const v = parseNumber(evValueRaw);
        let amount: number | null = null;
        if (v === null) fail(`Nilai event "${evValueRaw}" bukan angka.`);
        else if (kind === "dividend") {
          amount = Math.round(v * 100);
          if (amount < 10 || amount > 1000) fail("Dividen harus 0,1-10 % dari harga.");
        } else if (kind === "suspend") {
          amount = v;
          if (!Number.isInteger(v) || v < 1 || v > 30) fail("Suspensi harus bilangan bulat 1-30 menit.");
        } else {
          amount = Math.round(v * 100);
          if (amount < 0 || amount > 5000) fail("Sisa harga saat bangkrut harus 0-50 %.");
        }
        if (amount !== null && kind === "bankrupt") {
          if (seenSym.has(evAssetRaw))
            fail(`Aset bangkrut ${evAssetRaw} tidak boleh juga punya efek harga di berita yang sama.`);
          const prev = bankrupt.get(evAssetRaw);
          if (prev !== undefined)
            fail(
              `Aset ${evAssetRaw} sudah bangkrut di berita baris ${prev}; satu aset hanya bisa bangkrut sekali.`,
            );
          else if (preBankrupt.has(evAssetRaw))
            fail(
              `Aset ${evAssetRaw} sudah dipasang bangkrut di berita lain di database. Pakai mode Ganti kumpulan atau ganti asetnya.`,
            );
          else bankrupt.set(evAssetRaw, row.line);
        }
        if (!bad && amount !== null) event = { kind, symbol: evAssetRaw, amount };
      }
    }

    // laporan analisa: keempat paragraf wajib (tidak dibuat otomatis)
    const paras = ANALYSIS_FIELDS.map((f) =>
      cell(row.cells, f)
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+\n/g, "\n")
        .trim(),
    );
    const emptyNo = paras.flatMap((p, i) => (p === "" ? [i + 1] : []));
    if (emptyNo.length > 0)
      fail(
        `Laporan analisa wajib diisi keempat paragrafnya. Yang kosong: analisa_${emptyNo.join(", analisa_")}.`,
      );
    else {
      const tooLong = paras.findIndex((p) => p.length > MAX_ANALYSIS_LEN);
      if (tooLong >= 0) fail(`analisa_${tooLong + 1} terlalu panjang (maksimal ${MAX_ANALYSIS_LEN} huruf).`);
    }

    if (bad) continue;
    if (!rules.replace && existing.has(key)) {
      skipped++;
      issues.push({
        line: row.line,
        level: "warning",
        message: `"${title}" sudah ada di kumpulan, jadi dilewati.`,
      });
      continue;
    }
    const kind: NewsKind = event ? event.kind : "price";
    counts[kind]++;
    if (!paras.some((p) => p.includes("{waktu}"))) {
      noClock++;
      noClockLine ??= row.line;
    }
    items.push({ line: row.line, title, body, effects, event, kind, analysis: paras });
  }
  if (noClock > 0 && noClockLine !== null)
    issues.push({
      line: noClockLine,
      level: "warning",
      message: `${noClock} berita tanpa {waktu} di analisanya (baris ini yang pertama): laporannya tidak memuat perkiraan waktu.`,
    });
  issues.sort((a, b) => a.line - b.line);
  return done(rows.length, skipped);
}

// ---------- templat ----------
const csvNeedsQuote = (s: string) => /[",;\t\n\r]/.test(s) || s !== s.trim();
export const csvCell = (s: string) => (csvNeedsQuote(s) ? `"${s.replace(/"/g, '""')}"` : s);

export const TEMPLATE_HEADER = [
  "judul",
  "isi",
  "efek",
  "event",
  "aset_event",
  "nilai_event",
  "analisa_1",
  "analisa_2",
  "analisa_3",
  "analisa_4",
] as const;
export const TEMPLATE_FILENAME = "templat-berita.csv";

/**
 * Templat utama untuk admin: spreadsheet Google (tab Berita dengan contoh, tab Aset berisi kode, tab Petunjuk). Alamat `/copy`
 * membuat Google menawarkan salinan ke Drive pengguna, jadi templat asli tidak ikut terubah. Spreadsheet harus dibagikan "siapa saja
 * yang memiliki link" (Pelihat). Nama kolom di sana harus tetap sama dengan `TEMPLATE_HEADER`.
 */
export const TEMPLATE_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1GjhI65KaDGi9OTIPfNFlANevdrwiQ7_v-XKSxxbys7k/copy";

const EXAMPLE_ASSETS = ["AD", "AI", "AP", "BC", "BR", "CV", "DA", "GA", "GR", "HO", "IN", "KA"];
const efek = (n: number) =>
  EXAMPLE_ASSETS.slice(0, n)
    .map((s, i) => `${s} ${i % 2 === 0 ? "+" : "-"}${(2.5 + (i % 4) * 1.3).toFixed(1).replace(".", ",")}`)
    .join("; ");

/** CSV contoh (judul kolom + empat berita: harga, dividen, suspensi, bangkrut). Dipakai tes sebagai bukti contoh terbaca tanpa galat. */
export function templateCsv(): string {
  const row = (cells: string[]) => cells.map(csvCell).join(",");
  const analisa = (ringkasan: string): string[] => [
    `${ringkasan} Perkiraan efek berlaku sekitar {waktu}.`,
    "Ciri yang naik: perusahaan yang diuntungkan oleh kejadian di berita.",
    "Ciri yang turun: perusahaan yang dirugikan oleh kejadian di berita.",
    "Catatan: perusahaan lain bergerak tipis dan tidak layak dikejar.",
  ];
  return (
    "\uFEFF" +
    [
      TEMPLATE_HEADER.join(","),
      row([
        "Contoh berita harga",
        "Isi berita boleh beberapa kalimat.\nBaris baru di dalam sel tetap terbaca.",
        efek(10),
        "",
        "",
        "",
        ...analisa("Berita ini condong campuran."),
      ]),
      row([
        "Contoh berita dividen",
        "Perusahaan membagikan dividen kepada pemegang saham.",
        efek(10),
        "Dividen",
        "AP",
        "0,8",
        ...analisa("Berita ini condong naik."),
      ]),
      row([
        "Contoh berita suspensi",
        "Perdagangan saham dihentikan sementara.",
        efek(11),
        "Suspensi",
        "GA",
        "20",
        ...analisa("Berita ini condong campuran."),
      ]),
      row([
        "Contoh berita bangkrut",
        "Perusahaan dinyatakan pailit.",
        efek(10),
        "Bangkrut",
        "KA",
        "10",
        ...analisa("Berita ini condong turun."),
      ]),
    ].join("\n") +
    "\n"
  );
}
