import { describe, expect, it } from "vitest";
import { setSubmissionOpenSchema, submitSchema } from "./submit";

describe("submitSchema", () => {
  it("menerima beberapa link (satu per baris) dan merapikannya", () => {
    const r = submitSchema.parse({
      contest: "scratch",
      title: "  Game   Kucing \n Seru ",
      description: "  Satu game seru.\r\nDengan dua baris.  ",
      url: "  https://aistudio.google.com/apps/abc \r\n\r\n https://contoh.com/dua\n",
    });
    expect(r).toEqual({
      contest: "scratch",
      title: "Game Kucing Seru",
      description: "Satu game seru.\nDengan dua baris.",
      url: "https://aistudio.google.com/apps/abc\nhttps://contoh.com/dua",
    });
  });
  it("tidak memeriksa bentuk link: host lain, tanpa https, atau teks bebas diterima", () => {
    const ok = { contest: "website", title: "Judul", description: "Deskripsi yang cukup panjang." };
    for (const url of ["https://example.com/x", "http://example.com", "contoh.com", "teks bebas saja"])
      expect(submitSchema.safeParse({ ...ok, url }).success).toBe(true);
  });
  it("link kosong, hanya spasi, atau lebih dari 2000 karakter ditolak (path url)", () => {
    const ok = { contest: "website", title: "Judul", description: "Deskripsi yang cukup panjang." };
    for (const url of ["", "  \n\t ", "a".repeat(2001)]) {
      const r = submitSchema.safeParse({ ...ok, url });
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues[0].path[0]).toBe("url");
    }
  });
  it("menolak lomba tak dikenal dan masukan bukan teks", () => {
    const ok = { title: "Judul", description: "Deskripsi yang cukup panjang." };
    expect(submitSchema.safeParse({ contest: "lain", ...ok, url: "https://ai.studio/x" }).success).toBe(
      false,
    );
    expect(submitSchema.safeParse({ contest: "website", ...ok, url: 42 }).success).toBe(false);
    expect(submitSchema.safeParse(null).success).toBe(false);
  });
});

describe("submitSchema: judul dan deskripsi", () => {
  const base = { contest: "website", url: "https://ai.studio/x" };
  const path = (input: unknown) => {
    const r = submitSchema.safeParse(input);
    return r.success ? null : r.error.issues[0]?.path[0];
  };
  it("judul 2-100 huruf, deskripsi 10-1000 huruf", () => {
    const d = "Deskripsi yang cukup panjang.";
    expect(path({ ...base, title: "a", description: d })).toBe("title");
    expect(path({ ...base, title: "a".repeat(101), description: d })).toBe("title");
    expect(path({ ...base, title: "  ab  ", description: d })).toBeNull();
    expect(path({ ...base, title: "Judul", description: "pendek" })).toBe("description");
    expect(path({ ...base, title: "Judul", description: "x".repeat(1001) })).toBe("description");
    expect(path({ ...base, title: "Judul", description: "x".repeat(1000) })).toBeNull();
  });
  it("spasi saja dihitung kosong dan judul/deskripsi wajib ada", () => {
    expect(path({ ...base, title: "   ", description: "Deskripsi yang cukup panjang." })).toBe("title");
    expect(path({ ...base, title: "Judul" })).toBe("description");
    expect(path({ ...base, description: "Deskripsi yang cukup panjang." })).toBe("title");
  });
});

describe("setSubmissionOpenSchema", () => {
  it("menerima lomba dan boolean saja", () => {
    expect(setSubmissionOpenSchema.safeParse({ contest: "website", open: true }).success).toBe(true);
    expect(setSubmissionOpenSchema.safeParse({ contest: "website", open: "ya" }).success).toBe(false);
    expect(setSubmissionOpenSchema.safeParse({ contest: "x", open: true }).success).toBe(false);
  });
});
