import { describe, expect, it } from "vitest";
import { buildSubmissionsPage, submissionsCsv, submissionsFilename } from "./admin";

const teams = [
  { id: "t1", name: "Tim Elang" },
  { id: "t2", name: "Tim Banteng" },
  { id: "t3", name: 'Tim "Naga", Api' },
];
const gates = [
  { contest: "scratch", is_open: true },
  { contest: "website", is_open: false },
];
const subs = [
  {
    team_id: "t1",
    contest: "scratch",
    url: "https://ai.studio/apps/1",
    submit_count: 2,
    first_submitted_at: "2026-11-26T01:00:00Z",
    updated_at: "2026-11-26T02:00:00Z",
  },
  {
    team_id: "t3",
    contest: "scratch",
    url: "https://aistudio.google.com/apps/3",
    submit_count: 1,
    first_submitted_at: "2026-11-26T03:00:00Z",
    updated_at: "2026-11-26T03:00:00Z",
  },
];

describe("buildSubmissionsPage", () => {
  const page = buildSubmissionsPage(teams, gates, subs);
  const scratch = page.contests.find((c) => c.contest === "scratch")!;
  const website = page.contests.find((c) => c.contest === "website")!;

  it("semua tim tampil di tiap lomba, dengan hitungan yang sudah mengirim", () => {
    expect(page.totalTeams).toBe(3);
    expect(scratch.rows).toHaveLength(3);
    expect(scratch.sent).toBe(2);
    expect(website.sent).toBe(0);
  });
  it("status buka/tutup mengikuti saklar; lomba tanpa saklar dianggap tertutup", () => {
    expect(scratch.isOpen).toBe(true);
    expect(website.isOpen).toBe(false);
    expect(buildSubmissionsPage(teams, [], []).contests.every((c) => !c.isOpen)).toBe(true);
  });
  it("yang sudah mengirim dulu (terbaru di atas), yang belum menurut nama", () => {
    expect(scratch.rows.map((r) => r.teamId)).toEqual(["t3", "t1", "t2"]);
    expect(website.rows.map((r) => r.teamName)).toEqual(['Tim "Naga", Api', "Tim Banteng", "Tim Elang"]);
    expect(scratch.rows[2]).toMatchObject({ url: null, submitCount: 0, updatedAt: null });
  });
});

describe("submissionsCsv", () => {
  const board = buildSubmissionsPage(teams, gates, subs).contests[0];
  it("kepala, satu baris per tim, sel dengan koma/kutip dibungkus", () => {
    const lines = submissionsCsv(board).trimEnd().split("\n");
    expect(lines[0]).toBe("tim,link,jumlah_kirim,pertama_dikirim,terakhir_dikirim");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe(
      '"Tim ""Naga"", Api",https://aistudio.google.com/apps/3,1,2026-11-26T03:00:00Z,2026-11-26T03:00:00Z',
    );
    expect(lines[3]).toBe("Tim Banteng,,0,,");
  });
  it("nama berkas per lomba", () => {
    expect(submissionsFilename("website")).toBe("kiriman-website.csv");
  });
});
