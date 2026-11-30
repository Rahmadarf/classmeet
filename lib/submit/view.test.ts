import { describe, expect, it } from "vitest";
import { CONTEST_KEYS, CONTESTS, isContestKey, isValidLinks, linkLines, normalizeLinks } from "./view";

describe("normalizeLinks", () => {
  it("CRLF jadi LF, spasi/tab di ujung tiap baris dipangkas, baris kosong dibuang", () => {
    expect(normalizeLinks("\n https://ai.studio/x \r\n\r\n\thttps://contoh.com/y\t\n  \nteks bebas")).toBe(
      "https://ai.studio/x\nhttps://contoh.com/y\nteks bebas",
    );
    expect(normalizeLinks("   \n\t")).toBe("");
  });
  it("spasi di dalam baris dipertahankan (tidak ada validasi bentuk)", () => {
    expect(normalizeLinks("link bukan url")).toBe("link bukan url");
  });
});

describe("isValidLinks", () => {
  it("apa pun yang tidak kosong sah: bukan AI Studio, bukan https, beberapa baris", () => {
    for (const v of [
      "https://aistudio.google.com/apps/a",
      "http://contoh.com",
      "contoh.com/x",
      "https://a.com\nhttps://b.com",
      "teks",
    ])
      expect(isValidLinks(v)).toBe(true);
  });
  it("kosong atau hanya spasi/baris kosong ditolak; batas 2000 karakter sesudah dirapikan", () => {
    expect(isValidLinks("")).toBe(false);
    expect(isValidLinks("  \n\t\n ")).toBe(false);
    expect(isValidLinks("a".repeat(2000))).toBe(true);
    expect(isValidLinks("a".repeat(2001))).toBe(false);
    expect(isValidLinks(`${"a".repeat(1000)}   \n\n   ${"b".repeat(999)}`)).toBe(true);
  });
});

describe("linkLines", () => {
  it("http(s) yang sah jadi tautan; sisanya teks biasa", () => {
    expect(linkLines("https://ai.studio/x\nhttp://contoh.com/y?z=1\nteks bebas\ncontoh.com")).toEqual([
      { text: "https://ai.studio/x", href: "https://ai.studio/x" },
      { text: "http://contoh.com/y?z=1", href: "http://contoh.com/y?z=1" },
      { text: "teks bebas", href: null },
      { text: "contoh.com", href: null },
    ]);
  });
  it("skema berbahaya dan baris berspasi tidak pernah jadi tautan", () => {
    const lines = linkLines(
      "javascript:alert(1)\ndata:text/html,<script>\nhttps://a.com dan teks\nftp://x.com\nhttps://",
    );
    expect(lines.map((l) => l.href)).toEqual([null, null, null, null, null]);
  });
  it("kosong atau null menghasilkan daftar kosong", () => {
    expect(linkLines(null)).toEqual([]);
    expect(linkLines("")).toEqual([]);
    expect(linkLines(undefined)).toEqual([]);
  });
});

describe("lomba", () => {
  it("setiap kunci punya info", () => {
    for (const key of CONTEST_KEYS) expect(CONTESTS[key].key).toBe(key);
  });
  it("isContestKey hanya menerima kunci yang dikenal", () => {
    expect(isContestKey("scratch")).toBe(true);
    expect(isContestKey("website")).toBe(true);
    expect(isContestKey("lain")).toBe(false);
    expect(isContestKey(undefined)).toBe(false);
  });
});
