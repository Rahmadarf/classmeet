import { describe, expect, it } from "vitest";
import { saveChallengeSchema } from "@/lib/schemas/ctf";
import { importHasErrors, MAX_IMPORT_ROWS, parseChallenges, templateCsv, titleKey } from "./import";
import type { CtfPhaseInfo } from "./view";

const phases: CtfPhaseInfo[] = [
  { id: 1, name: "Warm-up", durationMin: 30, hintsFree: true, startsSec: 0 },
  { id: 2, name: "Main Challenge", durationMin: 60, hintsFree: false, startsSec: 1800 },
  { id: 3, name: "Strategy & Special", durationMin: 50, hintsFree: false, startsSec: 5400 },
  { id: 4, name: "Final Challenge", durationMin: 40, hintsFree: false, startsSec: 8400 },
];

const H = "judul,kategori,kesulitan,tipe,flag,A,B,C,D,kunci";

describe("templat", () => {
  it("terbaca tanpa galat dan tanpa peringatan, dan lolos skema form builder", () => {
    const r = parseChallenges(templateCsv(), phases);
    expect(r.issues).toEqual([]);
    expect(r.rows).toHaveLength(5);
    for (const row of r.rows) expect(saveChallengeSchema.safeParse(row.input).success).toBe(true);
  });
  it("memetakan isi templat dengan benar", () => {
    const [isian, sandi, pilihan, final] = parseChallenges(templateCsv(), phases).rows.map((r) => r.input);
    expect(isian).toMatchObject({ title: "Pola Angka", category: "logic", difficulty: "easy", points: 100, kind: "text", phaseId: 1, unlockMode: "open" });
    expect(isian.flags).toEqual(["FLAG{NUMBER_32}"]);
    expect(isian.hints).toEqual([
      { level: 1, body: "Lihat hubungan tiap angka dengan angka sebelumnya.", cost: 10 },
      { level: 2, body: "Setiap suku dikali dua.", cost: 20 },
    ]);
    expect(sandi).toMatchObject({ kind: "cipher", category: "crypto", difficulty: "normal", points: 200 });
    expect(sandi.flags).toEqual(["FLAG{HALO}", "HALO"]);
    expect(pilihan).toMatchObject({ kind: "choice", points: 300, options: ["Andi", "Budi", "Citra", "Dewi"], flags: ["Budi"] });
    expect(final).toMatchObject({ category: "final", difficulty: "final", points: 1000, phaseId: 4, unlockMode: "phase" });
  });
});

describe("kolom dan nilai", () => {
  it("urutan kolom bebas, huruf besar/kecil dan pemisah titik koma diabaikan", () => {
    const csv = "Flag;KESULITAN;Judul;Kategori\nFLAG{X};Mudah;Soal Satu;Logika\n";
    const r = parseChallenges(csv, phases);
    expect(r.delimiter).toBe(";");
    expect(r.issues).toEqual([]);
    expect(r.rows[0].input).toMatchObject({ title: "Soal Satu", category: "logic", difficulty: "easy", points: 100, flags: ["FLAG{X}"] });
  });
  it("pilihan ganda tanpa kolom tipe: dikenali dari opsi, flag = teks opsi kunci", () => {
    const r = parseChallenges(`${H}\nPilih,logic,easy,,,Merah,Biru,,,b\n`, phases);
    expect(r.issues).toEqual([]);
    expect(r.rows[0].input).toMatchObject({ kind: "choice", options: ["Merah", "Biru"], flags: ["Biru"] });
  });
  it("beberapa huruf kunci menerima beberapa jawaban", () => {
    const r = parseChallenges(`${H}\nPilih,logic,easy,,,Satu,Dua,Tiga,,a|c\n`, phases);
    expect(r.rows[0].input.flags).toEqual(["Satu", "Tiga"]);
  });
  it("sel berkutip boleh berisi koma dan baris baru", () => {
    const r = parseChallenges('judul,kategori,kesulitan,flag,deskripsi\n"Soal, A",logic,easy,FLAG{X},"baris 1\nbaris 2"\n', phases);
    expect(r.issues).toEqual([]);
    expect(r.rows[0].input.title).toBe("Soal, A");
    expect(r.rows[0].input.description).toBe("baris 1\nbaris 2");
  });
  it("biaya hint bawaan 10 per level, bisa diganti", () => {
    const r = parseChallenges("judul,kategori,kesulitan,flag,hint1,hint2,biaya2\nS,logic,easy,F,satu,dua,55\n", phases);
    expect(r.rows[0].input.hints).toEqual([
      { level: 1, body: "satu", cost: 10 },
      { level: 2, body: "dua", cost: 55 },
    ]);
  });
  it("urutan bawaan mengikuti nomor baris data; fase dikenali tanpa membedakan huruf", () => {
    const r = parseChallenges("judul,kategori,kesulitan,flag,fase\nA,logic,easy,F,warm-up\nB,logic,easy,G,MAIN challenge\n", phases);
    expect(r.rows.map((x) => [x.input.position, x.input.phaseId])).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });
  it("gambar lokal /ctf/... atau https diterima", () => {
    const r = parseChallenges("judul,kategori,kesulitan,flag,gambar,keterangan_gambar\nA,logic,easy,F,/ctf/a.png,Peta\n", phases);
    expect(r.rows[0].input.attachments).toEqual([{ url: "/ctf/a.png", label: "Peta" }]);
  });
  it("kolom tidak dikenal hanya jadi peringatan", () => {
    const r = parseChallenges("judul,kategori,kesulitan,flag,catatan\nA,logic,easy,F,x\n", phases);
    expect(importHasErrors(r)).toBe(false);
    expect(r.issues[0]).toMatchObject({ level: "warning", line: 1 });
    expect(r.rows).toHaveLength(1);
  });
});

describe("galat per baris", () => {
  const one = (row: string, head = "judul,kategori,kesulitan,flag,tipe,poin,fase,buka,gambar,urutan,hint1,biaya1") =>
    parseChallenges(`${head}\n${row}\n`, phases);
  const msg = (r: ReturnType<typeof one>) => r.issues.filter((i) => i.level === "error").map((i) => i.message).join(" | ");

  it.each([
    ["A,lain,easy,F,,,,,,,,", "Kategori"],
    ["A,logic,gampang,F,,,,,,,,", "Kesulitan"],
    [",logic,easy,F,,,,,,,,", "Judul kosong"],
    ["A,logic,easy,,,,,,,,,", "Flag kosong"],
    ["A,logic,easy,F,aneh,,,,,,,", "Tipe"],
    ["A,logic,easy,F,,abc,,,,,,", "Poin"],
    ["A,logic,easy,F,,99999,,,,,,", "Poin"],
    ["A,logic,easy,F,,,Fase X,,,,,", "Fase"],
    ["A,logic,easy,F,,,,fase,,,,", "butuh kolom fase"],
    ["A,logic,easy,F,,,,sesekali,,,,", "buka"],
    ["A,logic,easy,F,,,,,http://x.com/a.png,,,", "Gambar"],
    ["A,logic,easy,F,,,,,,-1,,", "Urutan"],
    ["A,logic,easy,F,,,,,,,petunjuk,x", "Biaya hint"],
  ])("%s -> galat memuat '%s'", (row, fragment) => {
    const r = one(row);
    expect(importHasErrors(r)).toBe(true);
    expect(msg(r)).toContain(fragment);
    expect(r.rows).toHaveLength(0);
  });

  it("baris bergalat tidak ikut, baris sehat tetap terbaca", () => {
    const r = parseChallenges("judul,kategori,kesulitan,flag\nBagus,logic,easy,F\nRusak,lain,easy,F\n", phases);
    expect(r.rows.map((x) => x.input.title)).toEqual(["Bagus"]);
    expect(r.issues.find((i) => i.level === "error")?.line).toBe(3);
    expect(r.dataRows).toBe(2);
  });
  it("judul kembar dalam berkas ditolak pada baris kedua", () => {
    const r = parseChallenges("judul,kategori,kesulitan,flag\nSama,logic,easy,F\n  sama ,logic,easy,G\n", phases);
    expect(r.rows).toHaveLength(1);
    expect(msg(r as never)).toContain("sudah dipakai di baris 2");
  });
  it("pilihan ganda: kunci kosong, kunci menunjuk opsi kosong, opsi kembar, opsi berlubang", () => {
    const head = "judul,kategori,kesulitan,tipe,A,B,C,D,kunci";
    const bad = (row: string) => parseChallenges(`${head}\n${row}\n`, phases);
    expect(msg(bad("P,logic,easy,pilihan,x,y,,,") as never)).toContain("Kunci jawaban kosong");
    expect(msg(bad("P,logic,easy,pilihan,x,y,,,d") as never)).toContain("opsi yang kosong");
    expect(msg(bad("P,logic,easy,pilihan,x,X,,,a") as never)).toContain("kembar");
    expect(msg(bad("P,logic,easy,pilihan,x,,z,,a") as never)).toContain("berurutan");
    expect(msg(bad("P,logic,easy,pilihan,x,,,,a") as never)).toContain("minimal 2 opsi");
    expect(msg(bad("P,logic,easy,pilihan,x,y,,,zz") as never)).toContain("tidak valid");
  });
  it("opsi untuk tipe bukan pilihan ganda hanya peringatan", () => {
    const r = parseChallenges("judul,kategori,kesulitan,tipe,flag,A,B\nS,logic,easy,teks,F,x,y\n", phases);
    expect(importHasErrors(r)).toBe(false);
    expect(r.issues.some((i) => i.level === "warning")).toBe(true);
    expect(r.rows[0].input.options).toEqual([]);
  });
});

describe("berkas", () => {
  it("berkas kosong, tanpa kolom wajib, tanpa kolom flag/kunci, tanpa baris data", () => {
    expect(importHasErrors(parseChallenges("", phases))).toBe(true);
    expect(parseChallenges("judul,kategori\nA,logic\n", phases).issues[0].message).toContain("kesulitan");
    expect(parseChallenges("judul,kategori,kesulitan\nA,logic,easy\n", phases).issues[0].message).toContain("flag");
    expect(parseChallenges("judul,kategori,kesulitan,flag\n", phases).issues[0].message).toContain("Tidak ada baris soal");
  });
  it("templat Bank Soal (kategori umum) ditolak dengan petunjuk, bukan diterima diam-diam", () => {
    const quiz = "kategori,pertanyaan,A,B,C,D,kunci,gambar\nSains,Planet bercincin?,Mars,Venus,Saturnus,Merkurius,C,\n";
    const r = parseChallenges(quiz, phases);
    expect(r.issues[0].message).toContain("judul");
  });
  it("BOM dan CRLF dari Excel terbaca", () => {
    const r = parseChallenges("﻿judul,kategori,kesulitan,flag\r\nA,logic,easy,F\r\n", phases);
    expect(r.issues).toEqual([]);
    expect(r.rows).toHaveLength(1);
  });
  it("lebih dari batas baris ditolak", () => {
    const lines = ["judul,kategori,kesulitan,flag"];
    for (let i = 0; i <= MAX_IMPORT_ROWS; i++) lines.push(`S${i},logic,easy,F${i}`);
    const r = parseChallenges(lines.join("\n"), phases);
    expect(importHasErrors(r)).toBe(true);
    expect(r.rows).toHaveLength(0);
  });
  it("titleKey merapikan spasi dan huruf besar/kecil", () => {
    expect(titleKey("  Pola   ANGKA ")).toBe("pola angka");
  });
});

describe("kolom prasyarat (soal berantai)", () => {
  const H2 = "judul,kategori,kesulitan,flag,prasyarat";
  it("terbaca sebagai daftar judul dan dipisah |", () => {
    const csv = `${H2}\nSatu,logic,easy,A,\nDua,logic,easy,B,Satu\nTiga,logic,easy,C,satu | DUA\n`;
    const r = parseChallenges(csv, phases);
    expect(r.issues).toEqual([]);
    expect(r.rows.map((x) => x.requiresTitles)).toEqual([[], ["Satu"], ["satu", "DUA"]]);
  });
  it("judul yang sudah ada di sistem diterima sebagai prasyarat", () => {
    const csv = `${H2}\nBaru,logic,easy,A,Judul Lama\n`;
    expect(importHasErrors(parseChallenges(csv, phases))).toBe(true);
    expect(parseChallenges(csv, phases, ["  judul   LAMA "]).issues).toEqual([]);
  });
  it("judul tak dikenal ditolak dengan nomor baris", () => {
    const r = parseChallenges(`${H2}\nSatu,logic,easy,A,\nDua,logic,easy,B,Hilang\n`, phases);
    expect(r.issues).toEqual([expect.objectContaining({ line: 3, level: "error", message: expect.stringContaining("Hilang") })]);
  });
  it("tidak boleh menjadi prasyarat dirinya sendiri, dan maksimal 5", () => {
    expect(importHasErrors(parseChallenges(`${H2}\nSatu,logic,easy,A,satu\n`, phases))).toBe(true);
    const many = ["a", "b", "c", "d", "e", "f"];
    const rows = many.map((t) => `${t},logic,easy,X,`).join("\n");
    const r = parseChallenges(`${H2}\n${rows}\nZ,logic,easy,X,${many.join("|")}\n`, phases);
    expect(r.issues.some((i) => i.message.includes("maksimal 5"))).toBe(true);
  });
  it("siklus antar baris berkas dilaporkan sekali", () => {
    const r = parseChallenges(`${H2}\nSatu,logic,easy,A,Tiga\nDua,logic,easy,B,Satu\nTiga,logic,easy,C,Dua\n`, phases);
    const cycles = r.issues.filter((i) => i.message.startsWith("Prasyarat berputar"));
    expect(cycles).toHaveLength(1);
    expect(importHasErrors(r)).toBe(true);
  });
  it("tanpa kolom prasyarat: requiresTitles kosong", () => {
    const r = parseChallenges(`${H}\nSatu,logic,easy,teks,FLAG{A},,,,,\n`, phases);
    expect(r.rows[0].requiresTitles).toEqual([]);
  });
});

describe("soal terminal", () => {
  const HT = "judul,kategori,kesulitan,tipe,flag,berkas,perintah,intro,mulai";
  const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const files = "=== /home/ctf/a.txt\nisi a\n=== /home/ctf/.s/b64\nRkxBRw==\n=== $ nmap t :: Pindai\n22 open";

  it("terbaca: berkas, perintah, intro, folder awal", () => {
    const r = parseChallenges(`${HT}\nJejak,observation,easy,terminal,FLAG{X},${cell(files)},ls|cat|base64,Halo,/home/ctf\n`, phases);
    expect(r.issues).toEqual([]);
    const t = r.rows[0].input.terminal!;
    expect(r.rows[0].input.kind).toBe("terminal");
    expect(t.allowed).toEqual(["base64", "cat", "ls"]);
    expect(t.intro).toBe("Halo");
    expect(t.startDir).toBe("/home/ctf");
    expect(t.files.map((f) => f.path)).toEqual(["/home/ctf/a.txt", "/home/ctf/.s/b64"]);
    expect(t.scripts).toEqual([{ line: "nmap t", output: "22 open", cue: "Pindai" }]);
    expect(saveChallengeSchema.safeParse(r.rows[0].input).success).toBe(true);
  });
  it("alias tipe dan bawaan perintah", () => {
    const r = parseChallenges(`${HT}\nA,logic,easy,konsol,FLAG{X},${cell(files)},,,\n`, phases);
    expect(r.issues).toEqual([]);
    expect(r.rows[0].input.terminal!.allowed).toEqual(["cat", "cd", "grep", "head", "ls", "pwd", "tail"]);
    expect(r.rows[0].input.terminal!.startDir).toBe("/home/ctf");
  });
  it("galat: tanpa berkas, perintah tak dikenal, path tak sah, folder awal tak sah", () => {
    expect(importHasErrors(parseChallenges(`${HT}\nA,logic,easy,terminal,FLAG{X},,ls,,\n`, phases))).toBe(true);
    const unknown = parseChallenges(`${HT}\nA,logic,easy,terminal,FLAG{X},${cell(files)},ls|rm,,\n`, phases);
    expect(unknown.issues.some((i) => i.message.includes("rm"))).toBe(true);
    const bad = parseChallenges(`${HT}\nA,logic,easy,terminal,FLAG{X},${cell("=== ../x\nisi")},ls,,\n`, phases);
    expect(bad.issues.some((i) => i.message.includes("tidak sah"))).toBe(true);
    expect(importHasErrors(parseChallenges(`${HT}\nA,logic,easy,terminal,FLAG{X},${cell(files)},ls,,relatif\n`, phases))).toBe(true);
  });
  it("kolom terminal pada soal non-terminal hanya diperingatkan", () => {
    const r = parseChallenges(`${HT}\nA,logic,easy,teks,FLAG{X},${cell(files)},ls,,\n`, phases);
    expect(importHasErrors(r)).toBe(false);
    expect(r.issues.some((i) => i.level === "warning")).toBe(true);
    expect(r.rows[0].input.terminal).toBeUndefined();
  });
});
