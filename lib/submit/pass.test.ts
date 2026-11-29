import { describe, expect, it } from "vitest";
import { passMatches, passValue } from "./pass";

describe("passMatches", () => {
  const team = "11111111-1111-4111-8111-111111111111";
  const other = "22222222-2222-4222-8222-222222222222";
  it("sah hanya bila tim DAN lomba sama dengan yang dipindai", () => {
    expect(passMatches(passValue(team, "website"), team, "website")).toBe(true);
    expect(passMatches(passValue(team, "scratch"), team, "scratch")).toBe(true);
  });
  it("izin lomba lain tidak berlaku (pindah lomba = scan ulang)", () => {
    expect(passMatches(passValue(team, "website"), team, "scratch")).toBe(false);
    expect(passMatches(passValue(team, "scratch"), team, "website")).toBe(false);
  });
  it("izin tim lain tidak berlaku", () => {
    expect(passMatches(passValue(other, "website"), team, "website")).toBe(false);
  });
  it("izin lama berisi id tim saja, kosong, atau tidak ada = tidak sah", () => {
    expect(passMatches(team, team, "website")).toBe(false);
    expect(passMatches(undefined, team, "website")).toBe(false);
    expect(passMatches(null, team, "website")).toBe(false);
    expect(passMatches("", team, "website")).toBe(false);
    expect(passMatches(`${team}:`, team, "website")).toBe(false);
  });
});
