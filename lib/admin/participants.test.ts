import { describe, expect, it } from "vitest";
import { filterParticipants, isFiltered, NO_FILTER } from "./participants";

const rows = [
  { name: "Budi Santoso", className: "XI IPA 1", captain: true, teamId: "a", teamName: "Tim 1" },
  { name: "Siti Aminah", className: "XI IPA 2", captain: false, teamId: "a", teamName: "Tim 1" },
  { name: "Rina Putri", className: null, captain: true, teamId: "b", teamName: "Tim 2" },
  { name: "Dedi  Kurniawan", className: "X IPA 2", captain: false, teamId: "b", teamName: "Tim 2" },
];

describe("filterParticipants", () => {
  it("tanpa filter mengembalikan semuanya", () => {
    expect(filterParticipants(rows, NO_FILTER)).toHaveLength(4);
    expect(isFiltered(NO_FILTER)).toBe(false);
  });

  it("menyaring peran", () => {
    expect(filterParticipants(rows, { ...NO_FILTER, role: "captain" }).map((r) => r.name)).toEqual([
      "Budi Santoso",
      "Rina Putri",
    ]);
    expect(filterParticipants(rows, { ...NO_FILTER, role: "member" })).toHaveLength(2);
  });

  it("menyaring tim", () => {
    expect(filterParticipants(rows, { ...NO_FILTER, teamId: "b" }).map((r) => r.teamName)).toEqual(["Tim 2", "Tim 2"]);
    expect(filterParticipants(rows, { ...NO_FILTER, teamId: "zzz" })).toEqual([]);
  });

  it("mencari nama, kelas, dan tim tanpa membedakan huruf besar kecil atau spasi ganda", () => {
    expect(filterParticipants(rows, { ...NO_FILTER, query: "  BUDI " })).toHaveLength(1);
    expect(filterParticipants(rows, { ...NO_FILTER, query: "ipa 2" })).toHaveLength(2);
    expect(filterParticipants(rows, { ...NO_FILTER, query: "dedi kurniawan" })).toHaveLength(1);
    expect(filterParticipants(rows, { ...NO_FILTER, query: "tim 2" })).toHaveLength(2);
  });

  it("menggabungkan filter", () => {
    const f = { query: "ipa", role: "member" as const, teamId: "a" };
    expect(filterParticipants(rows, f).map((r) => r.name)).toEqual(["Siti Aminah"]);
    expect(isFiltered(f)).toBe(true);
  });
});
