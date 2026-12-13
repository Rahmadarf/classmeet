import { describe, expect, it } from "vitest";
import {
  awayKind,
  describeSchedule,
  guardEnabled,
  isBulkInsert,
  isTeleportClick,
  logoutLocked,
  monitoring,
  newEventKey,
  parseSteps,
  penaltyFor,
  stepEpisode,
  violationMessage,
} from "./integrity";

describe("penaltyFor", () => {
  const steps = [25, 50, 100, 150, 200];
  it("mengikuti jadwal dan mengulang angka terakhir", () => {
    expect([1, 2, 3, 4, 5].map((n) => penaltyFor(steps, n))).toEqual(steps);
    expect(penaltyFor(steps, 6)).toBe(200);
    expect(penaltyFor(steps, 99)).toBe(200);
  });
  it("nomor di bawah 1 dianggap 1; jadwal kosong tidak memotong", () => {
    expect(penaltyFor(steps, 0)).toBe(25);
    expect(penaltyFor(steps, -3)).toBe(25);
    expect(penaltyFor([], 3)).toBe(0);
  });
  it("jadwal satu angka berlaku untuk semua", () => {
    expect(penaltyFor([40], 1)).toBe(40);
    expect(penaltyFor([40], 7)).toBe(40);
  });
});

describe("describeSchedule", () => {
  it("menyebut angka terakhir berulang", () => {
    expect(describeSchedule([25, 50, 100])).toBe("25, 50, lalu 100 untuk tiap pelanggaran berikutnya");
    expect(describeSchedule([30])).toBe("30 poin untuk tiap pelanggaran");
    expect(describeSchedule([])).toBe("");
  });
});

describe("keadaan penjaga", () => {
  it("guardEnabled: aktif selain mode off dan selain selesai", () => {
    expect(guardEnabled("off", "open")).toBe(false);
    expect(guardEnabled("strict", "setup")).toBe(true);
    expect(guardEnabled("log", "paused")).toBe(true);
    expect(guardEnabled("strict", "finished")).toBe(false);
  });
  it("monitoring: hanya saat jam open", () => {
    expect(monitoring("strict", "open")).toBe(true);
    expect(monitoring("log", "open")).toBe(true);
    expect(monitoring("strict", "setup")).toBe(false);
    expect(monitoring("strict", "paused")).toBe(false);
    expect(monitoring("off", "open")).toBe(false);
  });
  it("logoutLocked: hanya mode ketat saat berjalan atau jeda", () => {
    expect(logoutLocked("strict", "open")).toBe(true);
    expect(logoutLocked("strict", "paused")).toBe(true);
    expect(logoutLocked("strict", "setup")).toBe(false);
    expect(logoutLocked("strict", "finished")).toBe(false);
    expect(logoutLocked("log", "open")).toBe(false);
    expect(logoutLocked("off", "open")).toBe(false);
  });
});

describe("awayKind", () => {
  const home = { hidden: false, focused: true, fullscreen: true };
  it("di tempat = null", () => {
    expect(awayKind(home)).toBeNull();
    expect(awayKind({ ...home, fullscreen: null })).toBeNull(); // layar penuh tidak didukung: tidak dituntut
  });
  it("urutan prioritas: tab, window, layar penuh", () => {
    expect(awayKind({ hidden: true, focused: false, fullscreen: false })).toBe("tab_hidden");
    expect(awayKind({ hidden: false, focused: false, fullscreen: false })).toBe("window_blur");
    expect(awayKind({ hidden: false, focused: true, fullscreen: false })).toBe("fullscreen_exit");
  });
});

describe("stepEpisode", () => {
  it("melapor hanya pada peralihan ke keluar", () => {
    expect(stepEpisode(false, "tab_hidden")).toEqual({ away: true, report: "tab_hidden" });
    expect(stepEpisode(true, "window_blur")).toEqual({ away: true, report: null });
    expect(stepEpisode(true, "fullscreen_exit")).toEqual({ away: true, report: null });
  });
  it("kembali ke tempat mengakhiri kepergian; kepergian berikutnya melapor lagi", () => {
    expect(stepEpisode(true, null)).toEqual({ away: false, report: null });
    expect(stepEpisode(false, null)).toEqual({ away: false, report: null });
    const first = stepEpisode(false, "tab_hidden");
    const back = stepEpisode(first.away, null);
    expect(stepEpisode(back.away, "fullscreen_exit").report).toBe("fullscreen_exit");
  });
});

describe("newEventKey", () => {
  it("unik dan dalam batas panjang database (8..80)", () => {
    const a = newEventKey();
    const b = newEventKey();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(a.length).toBeLessThanOrEqual(80);
  });
});

describe("violationMessage", () => {
  const base = {
    recorded: true,
    counted: true,
    merged: false,
    n: 2,
    penalty: 50,
    violations: 2,
    nextPenalty: 100,
  };
  it("menyebut nomor, potongan, dan berikutnya", () => {
    expect(violationMessage(base)).toBe("Pelanggaran ke-2: −50 poin. Berikutnya −100 poin.");
  });
  it("tanpa potongan (tidak seharusnya terjadi lagi sejak skor boleh minus)", () => {
    expect(violationMessage({ ...base, penalty: 0 })).toContain("tanpa potongan");
  });
  it("tidak dihitung (digabung atau mode log): pesan netral", () => {
    expect(violationMessage({ ...base, counted: false, merged: true, n: null, penalty: 0 })).toBe(
      "Kamu meninggalkan halaman ujian.",
    );
  });
});

describe("parseSteps", () => {
  it("menerima angka dipisah koma atau spasi", () => {
    expect(parseSteps("25, 50, 100")).toEqual([25, 50, 100]);
    expect(parseSteps("10 20  30")).toEqual([10, 20, 30]);
    expect(parseSteps("40")).toEqual([40]);
  });
  it("menolak kosong, nol, di luar batas, bukan angka, dan lebih dari 10 angka", () => {
    expect(parseSteps("")).toBeNull();
    expect(parseSteps(" , ")).toBeNull();
    expect(parseSteps("10, 0")).toBeNull();
    expect(parseSteps("10001")).toBeNull();
    expect(parseSteps("10, x")).toBeNull();
    expect(parseSteps("1,2,3,4,5,6,7,8,9,10,11")).toBeNull();
    expect(parseSteps("1,2,3,4,5,6,7,8,9,10")).toHaveLength(10);
  });
});

describe("sinyal otomatisasi", () => {
  it("isBulkInsert: hanya insertText panjang", () => {
    expect(isBulkInsert("insertText", "a")).toBe(false);
    expect(isBulkInsert("insertText", "flag FLAG{abc}")).toBe(true);
    expect(isBulkInsert("insertCompositionText", "x".repeat(30))).toBe(false);
    expect(isBulkInsert("insertFromPaste", "x".repeat(30))).toBe(false);
    expect(isBulkInsert("insertText", null)).toBe(false);
    expect(isBulkInsert(undefined, "x".repeat(30))).toBe(false);
  });
  it("isTeleportClick: mouse yang mendarat jauh dari gerak terakhir", () => {
    expect(isTeleportClick({ x: 100, y: 100 }, { x: 105, y: 102 }, "mouse")).toBe(false);
    expect(isTeleportClick({ x: 100, y: 100 }, { x: 400, y: 300 }, "mouse")).toBe(true);
    expect(isTeleportClick(null, { x: 400, y: 300 }, "mouse")).toBe(false);
    expect(isTeleportClick({ x: 0, y: 0 }, { x: 400, y: 300 }, "touch")).toBe(false);
    expect(isTeleportClick({ x: 0, y: 0 }, { x: 400, y: 300 }, "pen")).toBe(false);
  });
});
