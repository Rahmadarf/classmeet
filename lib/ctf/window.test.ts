import { describe, expect, it } from "vitest";
import {
  clampRect,
  clearCtfSessionStorage,
  ctfStorageScope,
  defaultRect,
  emptyWinSet,
  MAP_ID,
  MAX_WINDOWS,
  parseRect,
  rectKey,
  shellKey,
  winReducer,
  type WinSet,
} from "./window";

const b = { w: 1000, h: 600 };
const r = { x: 10, y: 10, w: 400, h: 300 };

describe("clampRect", () => {
  it("menjaga window tetap di dalam stage", () => {
    expect(clampRect({ x: -50, y: -20, w: 400, h: 300 }, b)).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    expect(clampRect({ x: 900, y: 500, w: 400, h: 300 }, b)).toEqual({ x: 600, y: 300, w: 400, h: 300 });
  });
  it("membatasi ukuran antara minimum dan stage", () => {
    expect(clampRect({ x: 0, y: 0, w: 5000, h: 5000 }, b)).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
    expect(clampRect({ x: 0, y: 0, w: 10, h: 10 }, b)).toMatchObject({ w: 320, h: 220 });
  });
  it("stage lebih kecil dari minimum: ikut stage", () => {
    expect(clampRect({ x: 0, y: 0, w: 400, h: 400 }, { w: 300, h: 200 })).toEqual({ x: 0, y: 0, w: 300, h: 200 });
  });
  it("membulatkan nilai pecahan", () => {
    expect(clampRect({ x: 10.6, y: 3.2, w: 400.4, h: 300.5 }, b)).toEqual({ x: 11, y: 3, w: 400, h: 301 });
  });
});

describe("defaultRect", () => {
  it("berundak dan tetap di dalam stage", () => {
    const a = defaultRect(0, b);
    const c = defaultRect(1, b);
    expect(a.x + a.w).toBe(1000 - 24); // menempel di kanan
    expect(a.x - c.x).toBe(28); // berundak ke kiri
    expect(c.y - a.y).toBe(28); // dan ke bawah
    const small = defaultRect(5, { w: 400, h: 300 });
    expect(small.x + small.w).toBeLessThanOrEqual(400);
    expect(small.y + small.h).toBeLessThanOrEqual(300);
  });
});

function open(s: WinSet, id: string, kind: "challenge" | "map" = "challenge"): WinSet {
  return winReducer(s, { type: "open", id, kind, rect: r });
}

describe("winReducer", () => {
  it("open menjadikan soal aktif dan paling atas", () => {
    let s = open(emptyWinSet(), "a");
    s = open(s, "b");
    expect(s.active).toBe("b");
    expect(s.wins.find((w) => w.id === "b")!.z).toBeGreaterThan(s.wins.find((w) => w.id === "a")!.z);
  });

  it("open window yang sudah ada: naik ke atas, tanpa duplikat", () => {
    let s = open(open(emptyWinSet(), "a"), "b");
    s = open(s, "a");
    expect(s.wins).toHaveLength(2);
    expect(s.active).toBe("a");
    expect(s.wins.find((w) => w.id === "a")!.z).toBeGreaterThan(s.wins.find((w) => w.id === "b")!.z);
  });

  it("window peta tidak mengubah soal aktif", () => {
    let s = open(emptyWinSet(), "a");
    s = open(s, MAP_ID, "map");
    expect(s.active).toBe("a");
    s = winReducer(s, { type: "focus", id: MAP_ID });
    expect(s.active).toBe("a");
  });

  it("close soal aktif memindahkan aktif ke soal terlihat berikutnya", () => {
    let s = open(open(emptyWinSet(), "a"), "b");
    s = winReducer(s, { type: "close", id: "b" });
    expect(s.active).toBe("a");
    s = winReducer(s, { type: "close", id: "a" });
    expect(s.active).toBeNull();
    expect(s.wins).toHaveLength(0);
  });

  it("close window non-aktif tidak mengubah aktif", () => {
    let s = open(open(emptyWinSet(), "a"), "b");
    s = winReducer(s, { type: "close", id: "a" });
    expect(s.active).toBe("b");
  });

  it(`maksimum ${MAX_WINDOWS} window: yang paling lama tak disentuh dibuang`, () => {
    let s = emptyWinSet();
    for (const id of ["a", "b", "c", "d"]) s = open(s, id);
    s = winReducer(s, { type: "focus", id: "a" });
    s = open(s, "e");
    expect(s.wins).toHaveLength(MAX_WINDOWS);
    expect(s.wins.map((w) => w.id).sort()).toEqual(["a", "c", "d", "e"]);
  });

  it("focus id tak dikenal dan move", () => {
    const s0 = open(emptyWinSet(), "a");
    expect(winReducer(s0, { type: "focus", id: "x" })).toBe(s0);
    const s1 = winReducer(s0, { type: "move", id: "a", rect: { x: 1, y: 2, w: 3, h: 4 } });
    expect(s1.wins[0].rect).toEqual({ x: 1, y: 2, w: 3, h: 4 });
  });
});

describe("parseRect", () => {
  it("membaca JSON sah dan menolak yang rusak", () => {
    expect(parseRect(JSON.stringify(r))).toEqual(r);
    expect(parseRect(null)).toBeNull();
    expect(parseRect("{")).toBeNull();
    expect(parseRect('{"x":"1","y":2,"w":3,"h":4}')).toBeNull();
  });
});

describe("cakupan penyimpanan", () => {
  it("butuh tim dan awal putaran", () => {
    expect(ctfStorageScope("t1", "2026-11-27T01:00:00Z")).toBe("t1@2026-11-27T01:00:00Z");
    expect(ctfStorageScope(null, "x")).toBeNull();
    expect(ctfStorageScope("t1", null)).toBeNull();
  });
  it("kunci riwayat berbeda per cakupan", () => {
    expect(shellKey("a")).not.toBe(shellKey("b"));
  });
  it("clearCtfSessionStorage hanya menghapus kunci CTF", () => {
    const m = new Map<string, string>([
      ["ctf-shell", "1"],
      [shellKey("t@x"), "2"],
      [rectKey("c1"), "3"],
      ["lain", "4"],
    ]);
    const st = {
      get length() {
        return m.size;
      },
      key: (i: number) => [...m.keys()][i] ?? null,
      removeItem: (k: string) => void m.delete(k),
    };
    clearCtfSessionStorage(st);
    expect([...m.keys()]).toEqual(["lain"]);
  });
  it("dengan keep: riwayat cakupan lain dibuang, cakupan aktif dan posisi window tetap", () => {
    const m = new Map<string, string>([
      ["ctf-shell", "lama"],
      [shellKey("t@lama"), "2"],
      [shellKey("t@baru"), "3"],
      [rectKey("c1"), "4"],
    ]);
    const st = {
      get length() {
        return m.size;
      },
      key: (i: number) => [...m.keys()][i] ?? null,
      removeItem: (k: string) => void m.delete(k),
    };
    clearCtfSessionStorage(st, shellKey("t@baru"));
    expect([...m.keys()].sort()).toEqual([rectKey("c1"), shellKey("t@baru")].sort());
  });
});
