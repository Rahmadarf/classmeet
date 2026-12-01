import { describe, expect, it } from "vitest";
import {
  hasNewsErrors,
  parseEffectCell,
  parseNews,
  parseNumber,
  templateCsv,
  type NewsImportRules,
} from "./import";

const SYMBOLS =
  "AD AI AP BC BR CV DA GA GR HO IN KA KH LO MA MD MI NE PA PE PF PN SA SL SM TE TO UN VI XI".split(" ");
const rules = (over: Partial<NewsImportRules> = {}): NewsImportRules => ({
  assets: Object.fromEntries(SYMBOLS.map((s) => [s, `Aset ${s}`])),
  minAssets: 10,
  maxAssets: 15,
  maxEffectBps: 1500,
  existingTitles: [],
  bankruptSymbols: [],
  replace: false,
  ...over,
});
const efek = (n: number, from = 0) =>
  SYMBOLS.slice(from, from + n)
    .map((s, i) => `${s} ${i % 2 ? "-" : "+"}2,5`)
    .join("; ");
const HEAD = "judul,isi,efek,event,aset_event,nilai_event,analisa_1,analisa_2,analisa_3,analisa_4\n";
const PARAS = ["Ringkasan {waktu}.", "Ciri naik.", "Ciri turun.", "Catatan."];
const row = (
  title: string,
  efekCell: string,
  ev = "",
  aset = "",
  nilai = "",
  body = "Isi berita.",
  paras: string[] = PARAS,
) =>
  [title, body, efekCell, ev, aset, nilai, ...paras]
    .map((c) => (/[",\n;]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c))
    .join(",") + "\n";
const errors = (r: ReturnType<typeof parseNews>) =>
  r.issues.filter((i) => i.level === "error").map((i) => i.message);
const warnings = (r: ReturnType<typeof parseNews>) =>
  r.issues.filter((i) => i.level === "warning").map((i) => i.message);

describe("parseNumber", () => {
  it("titik atau koma desimal, tanda persen diabaikan", () => {
    expect(parseNumber("10,8")).toBe(10.8);
    expect(parseNumber("10.8 %")).toBe(10.8);
    expect(parseNumber("3")).toBe(3);
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber("-3")).toBeNull();
    expect(parseNumber("")).toBeNull();
  });
});

describe("parseEffectCell", () => {
  it("pemisah bebas, desimal koma atau titik, huruf kecil, tanda minus berbeda", () => {
    const r = parseEffectCell("CV +10,8; ga −11.2 | MI +3\nAP –0,5 · TE +1");
    expect(r.leftover).toBe("");
    expect(r.effects).toEqual([
      { symbol: "CV", pct: 10.8 },
      { symbol: "GA", pct: -11.2 },
      { symbol: "MI", pct: 3 },
      { symbol: "AP", pct: -0.5 },
      { symbol: "TE", pct: 1 },
    ]);
  });
  it("koma sebagai pemisah antar aset terbaca juga", () => {
    expect(parseEffectCell("CV +5,GA -3").effects).toEqual([
      { symbol: "CV", pct: 5 },
      { symbol: "GA", pct: -3 },
    ]);
  });
  it("sisa teks dan persen tanpa tanda dilaporkan", () => {
    expect(parseEffectCell("CV +5; sembarang").leftover).toBe("sembarang");
    expect(parseEffectCell("CV 5").unsigned).toBe("CV");
  });
});

describe("parseNews: berkas valid", () => {
  it("empat jenis berita terbaca dengan efek dan event dalam basis poin", () => {
    const csv =
      HEAD +
      row("Harga saja", efek(10)) +
      row("Berita dividen", efek(10), "Dividen", "AP", "0,8") +
      row("Berita suspensi", efek(12), "suspensi", "GA", "20") +
      row("Berita bangkrut", efek(10, 4), "BANGKRUT", "AD", "10");
    const r = parseNews(csv, rules());
    expect(r.issues).toEqual([]);
    expect(r.items.map((n) => n.kind)).toEqual(["price", "dividend", "suspend", "bankrupt"]);
    expect(r.counts).toEqual({ price: 1, dividend: 1, suspend: 1, bankrupt: 1 });
    expect(r.items[0].effects[0]).toEqual({ symbol: "AD", pct_bps: 250 });
    expect(r.items[0].effects[1]).toEqual({ symbol: "AI", pct_bps: -250 });
    expect(r.items[1].event).toEqual({ kind: "dividend", symbol: "AP", amount: 80 });
    expect(r.items[2].event).toEqual({ kind: "suspend", symbol: "GA", amount: 20 });
    expect(r.items[3].event).toEqual({ kind: "bankrupt", symbol: "AD", amount: 1000 });
  });
  it("titik koma (Excel lokal), tab, BOM, CRLF, dan isi beberapa baris dalam sel berkutip", () => {
    const semi = parseNews(
      `﻿judul;isi;efek;analisa_1;analisa_2;analisa_3;analisa_4\r\n"Satu";"Baris 1\nBaris 2";"${efek(10)}";"Satu {waktu}";Dua;Tiga;Empat\r\n`,
      rules(),
    );
    expect(semi.issues).toEqual([]);
    expect(semi.delimiter).toBe(";");
    expect(semi.items[0].body).toBe("Baris 1\nBaris 2");
    const tab = parseNews(
      `judul\tisi\tefek\tanalisa_1\tanalisa_2\tanalisa_3\tanalisa_4\nSatu\tIsi\t${efek(10)}\tA {waktu}\tB\tC\tD`,
      rules(),
    );
    expect(tab.delimiter).toBe("\t");
    expect(tab.items).toHaveLength(1);
  });
  it("hasil salin dari spreadsheet (tab) terbaca walau sel efek memuat koma dan titik koma", () => {
    const tsv = `judul\tisi\tefek\tanalisa_1\tanalisa_2\tanalisa_3\tanalisa_4\nSatu\tIsi\t${efek(10)}\tA {waktu}\tB\tC\tD\nDua\tIsi\t${efek(10, 2)}\tA {waktu}\tB\tC\tD\n`;
    const r = parseNews(tsv, rules());
    expect(r.issues).toEqual([]);
    expect(r.delimiter).toBe("\t");
    expect(r.items).toHaveLength(2);
  });
  it("judul kolom boleh bernama lain dan urutannya bebas; kolom event boleh tidak ada", () => {
    const r = parseNews(
      `Efek Harga,Judul Berita,Isi Berita,Analisa 1,Analisa 2,Analisa 3,Analisa 4\n"${efek(10)}",Satu,Isi,A {waktu},B,C,D\n`,
      rules(),
    );
    expect(r.issues).toEqual([]);
    expect(r.items[0].title).toBe("Satu");
  });
  it("baris kosong dilewati dan spasi ganda di judul dirapikan", () => {
    const r = parseNews(HEAD + ",,,,,\n" + row("  Judul   rapi ", efek(10)) + "\n", rules());
    expect(r.issues).toEqual([]);
    expect(r.items[0].title).toBe("Judul rapi");
    expect(r.dataRows).toBe(1);
  });
  it("templat bawaan terbaca tanpa galat dan memuat empat jenis", () => {
    const r = parseNews(templateCsv(), rules());
    expect(r.issues).toEqual([]);
    expect(r.counts).toEqual({ price: 1, dividend: 1, suspend: 1, bankrupt: 1 });
    expect(r.items[0].body).toContain("\n");
    expect(r.items.every((n) => n.analysis.length === 4)).toBe(true);
  });
});

describe("parseNews: galat efek", () => {
  const one = (efekCell: string, over?: Partial<NewsImportRules>) =>
    parseNews(HEAD + row("Judul", efekCell), rules(over));
  it("jumlah aset di luar batas", () => {
    expect(errors(one(efek(9)))[0]).toContain("harus 10-15");
    expect(errors(one(efek(16)))[0]).toContain("harus 10-15");
    expect(errors(one(efek(5), { minAssets: 4, maxAssets: 7 }))).toEqual([]);
  });
  it("kode aset tidak dikenal dan aset ganda", () => {
    expect(errors(one(efek(10) + "; ZZ +1")).some((m) => m.includes('"ZZ" tidak ada'))).toBe(true);
    expect(errors(one(efek(10) + "; AD +1")).some((m) => m.includes("AD muncul dua kali"))).toBe(true);
  });
  it("persen nol atau melebihi batas", () => {
    expect(errors(one(efek(9) + "; XI +0")).some((m) => m.includes("tidak boleh 0"))).toBe(true);
    expect(errors(one(efek(9) + "; XI +15,1")).some((m) => m.includes("melebihi batas ±15 %"))).toBe(true);
    expect(errors(one(efek(9) + "; XI +15"))).toEqual([]);
    expect(errors(one(efek(9) + "; XI -15"))).toEqual([]);
  });
  it("persen tanpa tanda dan teks yang tidak terbaca", () => {
    expect(errors(one(efek(10) + "; GR 5"))[0]).toContain("GR perlu tanda + atau −");
    expect(errors(one(efek(10) + "; sembarang"))[0]).toContain("tidak terbaca");
    expect(errors(one(""))[0]).toContain("harus 10-15");
  });
});

describe("parseNews: event", () => {
  const ev = (
    kind: string,
    aset: string,
    nilai: string,
    efekCell = efek(10),
    over?: Partial<NewsImportRules>,
  ) => parseNews(HEAD + row("Judul", efekCell, kind, aset, nilai), rules(over));
  it("rentang nilai per jenis", () => {
    expect(errors(ev("Dividen", "AP", "10"))).toEqual([]);
    expect(errors(ev("Dividen", "AP", "10,1"))[0]).toContain("0,1-10 %");
    expect(errors(ev("Dividen", "AP", "0,05"))[0]).toContain("0,1-10 %");
    expect(errors(ev("Suspensi", "AP", "30"))).toEqual([]);
    expect(errors(ev("Suspensi", "AP", "31"))[0]).toContain("1-30 menit");
    expect(errors(ev("Suspensi", "AP", "2,5"))[0]).toContain("bilangan bulat");
    expect(errors(ev("Bangkrut", "KA", "50"))).toEqual([]);
    expect(errors(ev("Bangkrut", "KA", "51"))[0]).toContain("0-50 %");
    expect(errors(ev("Bangkrut", "KA", "0"))).toEqual([]);
  });
  it("jenis, aset, dan nilai wajib konsisten", () => {
    expect(errors(ev("Lain", "AP", "5"))[0]).toContain("tidak dikenal");
    expect(errors(ev("Dividen", "", "5"))[0]).toContain("Aset event kosong");
    expect(errors(ev("Dividen", "ZZ", "5"))[0]).toContain('"ZZ" tidak ada');
    expect(errors(ev("Dividen", "AP", "abc"))[0]).toContain("bukan angka");
    expect(errors(ev("", "AP", "5"))[0]).toContain("jenis event kosong");
  });
  it("aset bangkrut tidak boleh juga punya efek harga", () => {
    expect(errors(ev("Bangkrut", "AD", "10", efek(10)))[0]).toContain("tidak boleh juga punya efek");
    expect(errors(ev("Dividen", "AD", "1", efek(10)))).toEqual([]);
  });
  it("satu aset hanya bangkrut sekali: di berkas dan di database", () => {
    const csv =
      HEAD + row("A", efek(10, 4), "Bangkrut", "AD", "10") + row("B", efek(10, 4), "Bangkrut", "AD", "10");
    expect(errors(parseNews(csv, rules()))[0]).toContain("sudah bangkrut di berita baris 2");
    const db = ev("Bangkrut", "KA", "10", efek(10), { bankruptSymbols: ["KA"] });
    expect(errors(db)[0]).toContain("sudah dipasang bangkrut di berita lain");
    expect(errors(ev("Bangkrut", "KA", "10", efek(10), { bankruptSymbols: ["KA"], replace: true }))).toEqual(
      [],
    );
  });
});

describe("parseNews: laporan analisa (wajib, tidak dibuat otomatis)", () => {
  const body = (paras: string[]) => HEAD + row("Judul", efek(10), "", "", "", "Isi.", paras);
  it("keempat paragraf dipakai apa adanya, baris baru dipertahankan, spasi di ujung dipangkas", () => {
    const r = parseNews(body(["Ringkasan {waktu}.", "Naik:\nsatu", "  Turun  ", "Catatan."]), rules());
    expect(r.issues).toEqual([]);
    expect(r.items[0].analysis).toEqual(["Ringkasan {waktu}.", "Naik:\nsatu", "Turun", "Catatan."]);
  });
  it("paragraf kosong adalah galat dan menyebut kolom yang kosong", () => {
    const r = parseNews(body(["Satu", "", "Tiga", ""]), rules());
    expect(errors(r)[0]).toContain("analisa_2, analisa_4");
    expect(r.items).toHaveLength(0);
  });
  it("semua kosong juga galat (tidak ada lagi analisa otomatis)", () => {
    const r = parseNews(body(["", "", "", ""]), rules());
    expect(errors(r)[0]).toContain("analisa_1, analisa_2, analisa_3, analisa_4");
    expect(r.items).toHaveLength(0);
  });
  it("kolom analisa wajib ada di judul kolom", () => {
    const r = parseNews("judul,isi,efek\nA,B," + efek(10) + "\n", rules());
    expect(errors(r)[0]).toContain("analisa_1, analisa_2, analisa_3, analisa_4");
    expect(r.items).toHaveLength(0);
  });
  it("paragraf terlalu panjang ditolak", () => {
    const r = parseNews(body(["a", "b", "c", "x".repeat(1501)]), rules());
    expect(errors(r)[0]).toContain("analisa_4 terlalu panjang");
    expect(errors(parseNews(body(["a", "b", "c", "x".repeat(1500)]), rules()))).toEqual([]);
  });
  it("berita tanpa {waktu} hanya mendapat satu peringatan gabungan", () => {
    const csv =
      HEAD +
      row("A", efek(10), "", "", "", "Isi.", ["a", "b", "c", "d"]) +
      row("B", efek(10), "", "", "", "Isi.", ["a", "b", "c", "d"]) +
      row("C", efek(10));
    const r = parseNews(csv, rules());
    expect(hasNewsErrors(r)).toBe(false);
    expect(warnings(r)).toHaveLength(1);
    expect(warnings(r)[0]).toContain("2 berita tanpa {waktu}");
    expect(r.items).toHaveLength(3);
  });
  it("templat bawaan: keempat contoh membawa analisa dan terbaca tanpa galat", () => {
    const r = parseNews(templateCsv(), rules());
    expect(r.issues).toEqual([]);
    expect(r.items.map((n) => n.analysis[0].includes("{waktu}"))).toEqual([true, true, true, true]);
  });
});

describe("parseNews: judul dan struktur berkas", () => {
  it("judul kembar di berkas adalah galat (tanpa membedakan huruf dan spasi)", () => {
    const r = parseNews(HEAD + row("Satu Dua", efek(10)) + row("satu   dua", efek(10)), rules());
    expect(errors(r)[0]).toContain("sama dengan berita di baris 2");
  });
  it("judul yang sudah ada dilewati dengan peringatan, kecuali mode Ganti", () => {
    const csv = HEAD + row("Sudah Ada", efek(10)) + row("Baru", efek(10));
    const r = parseNews(csv, rules({ existingTitles: ["sudah  ada"] }));
    expect(hasNewsErrors(r)).toBe(false);
    expect(r.items.map((n) => n.title)).toEqual(["Baru"]);
    expect(r.skipped).toBe(1);
    expect(warnings(r)[0]).toContain("dilewati");
    const g = parseNews(csv, rules({ existingTitles: ["sudah ada"], replace: true }));
    expect(g.items).toHaveLength(2);
    expect(g.skipped).toBe(0);
  });
  it("judul dan isi kosong, kolom wajib hilang, berkas kosong, kolom tak dikenal", () => {
    expect(errors(parseNews(HEAD + row("", efek(10)), rules()))[0]).toContain("Judul kosong");
    expect(errors(parseNews(HEAD + row("A", efek(10), "", "", "", ""), rules()))[0]).toContain(
      "Isi berita kosong",
    );
    expect(errors(parseNews("judul,isi\nA,B\n", rules()))[0]).toContain("Kolom wajib yang belum ada: efek");
    expect(errors(parseNews("", rules()))[0]).toContain("kosong");
    expect(warnings(parseNews(HEAD.trimEnd() + ",catatan\n", rules()))[0]).toContain('"catatan"');
  });
  it("nomor baris sesuai berkas dan galat satu baris tidak menahan baris lain", () => {
    const r = parseNews(
      HEAD + row("Baik", efek(10)) + row("Buruk", efek(3)) + row("Baik Lagi", efek(10)),
      rules(),
    );
    expect(r.issues[0].line).toBe(3);
    expect(r.items.map((n) => n.title)).toEqual(["Baik", "Baik Lagi"]);
  });
  it("lebih dari 1.000 berita ditolak", () => {
    const body = Array.from({ length: 1001 }, (_, i) => row(`B${i}`, efek(10))).join("");
    expect(errors(parseNews(HEAD + body, rules()))[0]).toContain("Terlalu banyak berita");
  });
});
