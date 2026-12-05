import { describe, expect, it } from "vitest";
import { FUTSAL_PRIZES, mapSanctions, sanctionTotal } from "./sanctions";

describe("sanctionTotal", () => {
  it("kuning 250rb, kuning kedua 350rb, merah 400rb", () => {
    expect(sanctionTotal(1, 0, 0)).toBe(250_000);
    expect(sanctionTotal(0, 1, 0)).toBe(350_000);
    expect(sanctionTotal(0, 0, 1)).toBe(400_000);
    expect(sanctionTotal(0, 0, 0)).toBe(0);
  });
  it("pemain dengan dua kuning terkena 250rb + 350rb = 600rb", () => {
    expect(sanctionTotal(1, 1, 0)).toBe(600_000);
  });
  it("menjumlahkan campuran", () => {
    expect(sanctionTotal(3, 2, 1)).toBe(3 * 250_000 + 2 * 350_000 + 400_000);
  });
  it("hadiah juara 1, 2, 3", () => {
    expect([...FUTSAL_PRIZES]).toEqual([1_500_000, 750_000, 400_000]);
  });
});

describe("mapSanctions", () => {
  it("memetakan, menghitung total, mengurutkan total terbesar dahulu, dan melewati baris rusak", () => {
    const rows = mapSanctions([
      { team_id: "a", name: "Tim A", first_yellow: 1, second_yellow: 0, red: 0 },
      { team_id: "b", name: "Tim B", first_yellow: 1, second_yellow: 1, red: 1 },
      { name: "tanpa id" },
      "bukan objek",
    ]);
    expect(rows.map((r) => [r.name, r.total])).toEqual([
      ["Tim B", 1_000_000],
      ["Tim A", 250_000],
    ]);
  });
  it("angka negatif atau bukan angka dianggap 0; bukan array menjadi kosong", () => {
    expect(mapSanctions([{ team_id: "a", name: "A", first_yellow: -2, second_yellow: "x", red: 1 }])[0]).toMatchObject({ firstYellow: 0, secondYellow: 0, red: 1, total: 400_000 });
    expect(mapSanctions(null)).toEqual([]);
  });
});
