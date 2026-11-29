import { describe, expect, it } from "vitest";
import {
  buildCue,
  cleanPath,
  DEFAULT_ALLOWED,
  formatTerminalSpec,
  parseCommandLine,
  parseTerminalSpec,
  specTree,
  TERMINAL_COMMANDS,
  terminalPrompt,
} from "./terminal";

const ok = (line: string) => {
  const r = parseCommandLine(line);
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe("parseCommandLine", () => {
  it("baris kosong: pipeline kosong", () => {
    expect(ok("   ")).toEqual({ ok: true, pipeline: [], raw: "" });
  });
  it("memecah argumen dan merapikan spasi", () => {
    const r = ok("  ls   -la   /home  ");
    expect(r.pipeline).toEqual([{ argv: ["ls", "-la", "/home"] }]);
    expect(r.raw).toBe("ls -la /home");
  });
  it("kutip tunggal dan ganda menjaga spasi dan tanda khusus", () => {
    expect(ok(`grep "kata dua" 'file satu.txt'`).pipeline[0].argv).toEqual(["grep", "kata dua", "file satu.txt"]);
    expect(ok(`tr 'A-Za-z' 'N-ZA-Mn-za-m'`).pipeline[0].argv).toEqual(["tr", "A-Za-z", "N-ZA-Mn-za-m"]);
    expect(ok(`echo "a | b ; c"`).pipeline[0].argv).toEqual(["echo", "a | b ; c"]);
    expect(ok(`echo ""`).pipeline[0].argv).toEqual(["echo", ""]);
  });
  it("escape dengan backslash", () => {
    expect(ok(String.raw`echo a\ b`).pipeline[0].argv).toEqual(["echo", "a b"]);
    expect(ok(String.raw`echo "say \"hi\""`).pipeline[0].argv).toEqual(["echo", 'say "hi"']);
  });
  it("pipe memisahkan tahap", () => {
    const r = ok("cat log.txt | grep admin | wc -l");
    expect(r.pipeline.map((s) => s.argv)).toEqual([["cat", "log.txt"], ["grep", "admin"], ["wc", "-l"]]);
    expect(ok("cat a|rev").pipeline).toHaveLength(2);
  });
  it("menolak sintaks yang tidak didukung dengan pesan ramah", () => {
    for (const bad of ["ls; rm x", "ls && pwd", "echo a > f", "cat < f", "echo `id`", "echo $(id)", "echo ${HOME}", "a || b"]) {
      const r = parseCommandLine(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/^bash: /);
    }
  });
  it("tanda khusus di dalam kutip tunggal tidak ditolak", () => {
    expect(ok("echo ';' '>' '$(x)'").pipeline[0].argv).toEqual(["echo", ";", ">", "$(x)"]);
  });
  it("kutip belum ditutup dan tahap kosong", () => {
    expect(parseCommandLine(`echo "abc`).ok).toBe(false);
    expect(parseCommandLine("ls |").ok).toBe(false);
    expect(parseCommandLine("| ls").ok).toBe(false);
    expect(parseCommandLine("ls | | wc").ok).toBe(false);
  });
  it("batas panjang, jumlah tahap, dan argumen", () => {
    expect(parseCommandLine("a".repeat(201)).ok).toBe(false);
    expect(parseCommandLine(Array(6).fill("cat x").join(" | ")).ok).toBe(false);
    expect(parseCommandLine(Array(5).fill("cat x").join(" | ")).ok).toBe(true);
    expect(parseCommandLine("echo " + Array(12).fill("a").join(" ")).ok).toBe(false);
    expect(parseCommandLine("echo " + "x".repeat(121)).ok).toBe(false);
  });
});

describe("cue card dan prompt", () => {
  it("memuat perintah yang diizinkan menurut urutan katalog, lalu cue skrip", () => {
    const cue = buildCue({ allowed: ["grep", "ls", "cat"], cue: [{ cmd: "nmap target", desc: "Pindai port" }] });
    expect(cue.map((c) => c.cmd.split(" ")[0])).toEqual(["ls", "cat", "grep", "nmap"]);
    expect(cue[3]).toEqual({ cmd: "nmap target", desc: "Pindai port" });
    expect(cue.every((c) => c.desc.length > 0)).toBe(true);
  });
  it("katalog punya satu entri unik per perintah dan bawaan semuanya dikenal", () => {
    const names = TERMINAL_COMMANDS.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    for (const d of DEFAULT_ALLOWED) expect(names).toContain(d);
    expect(DEFAULT_ALLOWED).toEqual([...DEFAULT_ALLOWED].sort());
  });
  it("prompt memendekkan folder awal menjadi ~", () => {
    expect(terminalPrompt("ctf", "target", "/home/ctf", "/home/ctf")).toBe("ctf@target:~$");
    expect(terminalPrompt("ctf", "target", "/home/ctf/log", "/home/ctf")).toBe("ctf@target:~/log$");
    expect(terminalPrompt("ctf", "target", "/var", "/home/ctf")).toBe("ctf@target:/var$");
  });
});

describe("cleanPath", () => {
  it("merapikan dan menolak path yang tidak sah", () => {
    expect(cleanPath("/a//b/./c")).toBe("/a/b/c");
    expect(cleanPath("/")).toBe("/");
    expect(cleanPath("a/b")).toBeNull();
    expect(cleanPath("/a/../b")).toBeNull();
    expect(cleanPath("/a/b$")).toBeNull();
    expect(cleanPath("/" + "a/".repeat(9))).toBeNull();
    expect(cleanPath("/.rahasia/pesan.b64")).toBe("/.rahasia/pesan.b64");
  });
});

describe("format penulisan berkas", () => {
  const spec = [
    "# komentar",
    "=== /home/ctf/catatan.txt",
    "Petunjuk: ada folder tersembunyi.",
    "baris dua",
    "",
    "=== /home/ctf/.rahasia/pesan.b64",
    "RkxBR3tPS30=",
    "=== /var/kosong/",
    "=== $ nmap  target :: Pindai port target",
    "22/tcp open ssh",
    "=== $ ./rahasia",
    "tanpa cue",
  ].join("\n");

  it("mengurai file, folder kosong, dan perintah skrip", () => {
    const r = parseTerminalSpec(spec);
    expect(r.issues).toEqual([]);
    expect(r.files).toEqual([
      { path: "/home/ctf/catatan.txt", isDir: false, content: "Petunjuk: ada folder tersembunyi.\nbaris dua" },
      { path: "/home/ctf/.rahasia/pesan.b64", isDir: false, content: "RkxBR3tPS30=" },
      { path: "/var/kosong", isDir: true, content: "" },
    ]);
    expect(r.scripts).toEqual([
      { line: "nmap target", output: "22/tcp open ssh", cue: "Pindai port target" },
      { line: "./rahasia", output: "tanpa cue", cue: "" },
    ]);
  });
  it("format lalu urai kembali menghasilkan hal yang sama (folder induk tidak ditulis)", () => {
    const r = parseTerminalSpec(spec);
    const withParents = [
      { path: "/", isDir: true, content: "" },
      { path: "/home", isDir: true, content: "" },
      { path: "/home/ctf", isDir: true, content: "" },
      ...r.files,
    ];
    const text = formatTerminalSpec(withParents, r.scripts);
    expect(text).not.toContain("=== /home/ctf/\n");
    const again = parseTerminalSpec(text);
    expect(again.issues).toEqual([]);
    expect(again.files).toEqual(r.files);
    expect(again.scripts).toEqual(r.scripts);
  });
  it("galat dilaporkan dengan nomor baris", () => {
    const r = parseTerminalSpec(["teks liar", "=== relatif/file", "x", "=== /a/../b", "=== /ok", "x", "=== /ok", "y", "=== $ ", "=== /dir/", "isi"].join("\n"));
    const lines = r.issues.map((i) => i.line);
    expect(lines).toEqual(expect.arrayContaining([1, 2, 4, 7, 9, 10]));
  });
  it("file dipakai sebagai folder, batas isi, dan skrip kembar", () => {
    expect(parseTerminalSpec("=== /a\nx\n=== /a/b\ny").issues.some((i) => i.message.includes("adalah file"))).toBe(true);
    expect(parseTerminalSpec("=== /a\n" + "x".repeat(4001)).issues).toHaveLength(1);
    expect(parseTerminalSpec("=== $ ls\na\n=== $  ls \nb").issues[0].message).toContain("kembar");
    expect(parseTerminalSpec("=== $ ls :: " + "c".repeat(121)).issues).toHaveLength(1);
  });
  it("pohon ringkas menandai folder dengan /", () => {
    expect(specTree(parseTerminalSpec(spec).files)).toEqual(["/home/ctf/.rahasia/pesan.b64", "/home/ctf/catatan.txt", "/var/kosong/"]);
  });
});
