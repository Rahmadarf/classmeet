import { describe, expect, it } from "vitest";
import { enqueue, MAX_QUEUE, STALE_MS, takeNext, unseen, type Announcement } from "./queue";

const NOW = Date.parse("2026-12-13T10:00:00Z");
const ann = (id: string, ageMs = 1000, forced = false): Announcement => ({
  id,
  title: id,
  body: "isi",
  publishedAt: new Date(NOW - ageMs).toISOString(),
  forced,
});

describe("enqueue", () => {
  it("mengabaikan id yang sama", () => {
    const q = enqueue([ann("a")], ann("a"));
    expect(q).toHaveLength(1);
  });
  it("membuang yang paling lama bila melebihi batas", () => {
    let q: Announcement[] = [];
    for (let i = 0; i < MAX_QUEUE + 2; i += 1) q = enqueue(q, ann(`n${i}`));
    expect(q).toHaveLength(MAX_QUEUE);
    expect(q[0].id).toBe("n2");
  });
});

describe("takeNext", () => {
  it("mengambil yang pertama dan menyisakan sisanya", () => {
    const r = takeNext([ann("a"), ann("b")], NOW);
    expect(r?.item.id).toBe("a");
    expect(r?.rest.map((x) => x.id)).toEqual(["b"]);
  });
  it("membuang yang basi", () => {
    const r = takeNext([ann("lama", STALE_MS + 1), ann("baru")], NOW);
    expect(r?.item.id).toBe("baru");
  });
  it("forced tidak dibuang walau basi", () => {
    expect(takeNext([ann("uji", STALE_MS * 10, true)], NOW)?.item.id).toBe("uji");
  });
  it("kosong bila semua basi", () => {
    expect(takeNext([ann("lama", STALE_MS + 1)], NOW)).toBeNull();
  });
});

describe("unseen", () => {
  it("memberi yang belum terlihat dari yang paling lama", () => {
    // daftar sumber terurut terbaru dulu
    const items = [{ id: "c" }, { id: "b" }, { id: "a" }];
    expect(unseen(items, new Set(["a"])).map((i) => i.id)).toEqual(["b", "c"]);
  });
});
