import { describe, expect, it } from "vitest";
import { colorizeCommand, colorizeLine, colorizeOutput, colorizePrompt } from "./colorize";

const text = (segs: { text: string }[]) => segs.map((s) => s.text).join("");

describe("colorizePrompt", () => {
  it("user@host hijau, path biru, $ polos", () => {
    expect(colorizePrompt("ctf@latihan:~/sub$")).toEqual([
      { text: "ctf@latihan", tone: "green", bold: true },
      { text: ":", tone: "plain" },
      { text: "~/sub", tone: "blue", bold: true },
      { text: "$", tone: "plain" },
    ]);
  });
  it("bentuk lain tetap utuh", () => {
    expect(text(colorizePrompt("aneh"))).toBe("aneh");
  });
});

describe("colorizeCommand", () => {
  it("tidak pernah mengubah teksnya", () => {
    for (const l of ["ls -la /home", "cat a.txt | grep -i 'x y' | wc -l", "  open  3 ", "flag FLAG{a | b}", 'echo "dua  spasi"', ""]) {
      expect(text(colorizeCommand(l))).toBe(l);
    }
  });
  it("perintah, opsi, string, dan pipe", () => {
    const s = colorizeCommand("cat a.txt | grep -i 'x y'");
    expect(s.find((x) => x.text === "cat")).toMatchObject({ tone: "green", bold: true });
    expect(s.find((x) => x.text === "a.txt")).toMatchObject({ tone: "plain" });
    expect(s.find((x) => x.text === "|")).toMatchObject({ tone: "cyan" });
    expect(s.find((x) => x.text === "grep")).toMatchObject({ tone: "green" });
    expect(s.find((x) => x.text === "-i")).toMatchObject({ tone: "cyan" });
    expect(s.find((x) => x.text === "'x y'")).toMatchObject({ tone: "yellow" });
  });
  it("jawaban flag kuning seluruhnya", () => {
    const s = colorizeCommand("flag FLAG{a | b}");
    expect(s[0]).toMatchObject({ text: "flag", tone: "green" });
    expect(s[s.length - 1]).toEqual({ text: "FLAG{a | b}", tone: "yellow" });
  });
});

describe("colorizeLine", () => {
  it("tag status dan nomor target", () => {
    const s = colorizeLine(" 1  [OPEN]    100  Jejak  (logic/easy)  FIRST BLOOD +20");
    expect(s.find((x) => x.text === "1")).toMatchObject({ tone: "blue" });
    expect(s.find((x) => x.text === "[OPEN]")).toMatchObject({ tone: "green" });
    expect(s.find((x) => x.text === "FIRST BLOOD +20")).toMatchObject({ tone: "yellow" });
    expect(colorizeLine(" 2  [LOCKED]   100  X").find((x) => x.text === "[LOCKED]")).toMatchObject({ tone: "red" });
    expect(colorizeLine(" 3  [SOLVED]  +120  X").find((x) => x.text === "[SOLVED]")).toMatchObject({ tone: "blue" });
  });
  it("hasil flag, feed, dan flag di keluaran", () => {
    expect(colorizeLine("[ OK ] ACCESS GRANTED")[0]).toMatchObject({ tone: "green" });
    expect(colorizeLine("[ !! ] ACCESS DENIED")[0]).toMatchObject({ tone: "red" });
    expect(colorizeLine("[feed] Tim A FIRST BLOOD \"X\" (+10)")[0]).toMatchObject({ text: "[feed]", tone: "cyan" });
    expect(colorizeLine("isi: FLAG{ketemu}").find((x) => x.text === "FLAG{ketemu}")).toMatchObject({ tone: "yellow" });
  });
  it("galat shell merah, header fase redup, petunjuk kunci kuning", () => {
    expect(colorizeLine("bash: foo: command not found")).toEqual([{ text: "bash: foo: command not found", tone: "red" }]);
    expect(colorizeLine("ls: cannot access 'x': No such file or directory")[0].tone).toBe("red");
    expect(colorizeLine("// Warm-up")[0].tone).toBe("dim");
    expect(colorizeLine("      -> Selesaikan dulu: A")[0].tone).toBe("yellow");
  });
  it("status berlabel dan pilihan bernomor", () => {
    const st = colorizeLine("  Skor       : 340");
    expect(st[1]).toMatchObject({ text: "Skor", tone: "dim" });
    expect(colorizeLine("  1) merah")[1]).toMatchObject({ text: "1)", tone: "cyan" });
  });
  it("ls -l: folder biru", () => {
    expect(colorizeLine("drwxr-xr-x ctf ctf   4096 .rahasia")[2]).toMatchObject({ text: ".rahasia", tone: "blue" });
    expect(colorizeLine("-rw-r--r-- ctf ctf     12 a.txt")[2]).toMatchObject({ text: "a.txt", tone: "plain" });
  });
  it("baris biasa tidak berubah teksnya", () => {
    for (const l of ["halo dunia", "", "  spasi di depan", "[OPEN] sendirian"]) expect(text(colorizeLine(l))).toBe(l);
  });
});

describe("help", () => {
  it("judul kuning, perintah hijau, argumen cyan, penjelasan redup", () => {
    const rows = colorizeOutput("Perintah:\n  open <no|judul>   Buka soal\n  ls [-a]\n\nPipe: cmd | cmd", "help");
    expect(rows[0][0]).toMatchObject({ tone: "yellow" });
    expect(rows[1].find((x) => x.text === "open")).toMatchObject({ tone: "green" });
    expect(rows[1].find((x) => x.text.includes("<no|judul>"))).toMatchObject({ tone: "cyan" });
    expect(rows[1][rows[1].length - 1]).toMatchObject({ text: "Buka soal", tone: "dim" });
    expect(rows[2].find((x) => x.text === "ls")).toMatchObject({ tone: "green" });
    expect(text(rows[3])).toBe("");
    expect(rows[4][0]).toMatchObject({ tone: "dim" });
    for (const [i, l] of ["Perintah:", "  open <no|judul>   Buka soal", "  ls [-a]", "", "Pipe: cmd | cmd"].entries()) expect(text(rows[i])).toBe(l);
  });
});
