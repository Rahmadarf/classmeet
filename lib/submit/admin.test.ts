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
    title: "Game Kucing",
    description: 'Game platformer\nbaris dua, dengan "kutip"',
    submit_count: 2,
    first_submitted_at: "2026-11-26T01:00:00Z",
    updated_at: "2026-11-26T02:00:00Z",
  },
  {
    team_id: "t3",
    contest: "scratch",
    url: "https://aistudio.google.com/apps/3",
    title: null,
    description: null,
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
  it("judul dan deskripsi ikut terbawa; kiriman lama dan tim yang belum mengirim bernilai null", () => {
    expect(scratch.rows.find((r) => r.teamId === "t1")).toMatchObject({ title: "Game Kucing" });
    expect(scratch.rows.find((r) => r.teamId === "t3")).toMatchObject({
      url: expect.any(String),
      title: null,
      description: null,
    });
    expect(scratch.rows.find((r) => r.teamId === "t2")).toMatchObject({ url: null, title: null });
  });
  it("yang sudah mengirim dulu (terbaru di atas), yang belum menurut nama", () => {
    expect(scratch.rows.map((r) => r.teamId)).toEqual(["t3", "t1", "t2"]);
    expect(website.rows.map((r) => r.teamName)).toEqual(['Tim "Naga", Api', "Tim Banteng", "Tim Elang"]);
    expect(scratch.rows[2]).toMatchObject({ url: null, submitCount: 0, updatedAt: null });
  });
});

describe("buildSubmissionsPage: satu baris per tim", () => {
  const page = buildSubmissionsPage(teams, gates, [
    ...subs,
    {
      team_id: "t1",
      contest: "website",
      url: "https://ai.studio/apps/w1",
      title: "Toko Batik",
      description: "Website toko batik.",
      submit_count: 1,
      first_submitted_at: "2026-11-26T05:00:00Z",
      updated_at: "2026-11-26T05:00:00Z",
    },
  ]);
  it("satu baris per tim dengan entri kedua lomba (null bila belum mengirim)", () => {
    expect(page.teams).toHaveLength(3);
    const t1 = page.teams.find((t) => t.teamId === "t1")!;
    expect(t1.entries.scratch).toMatchObject({ title: "Game Kucing" });
    expect(t1.entries.website).toMatchObject({ title: "Toko Batik" });
    const t3 = page.teams.find((t) => t.teamId === "t3")!;
    expect(t3.entries.scratch).not.toBeNull();
    expect(t3.entries.website).toBeNull();
    const t2 = page.teams.find((t) => t.teamId === "t2")!;
    expect(t2.entries).toEqual({ scratch: null, website: null });
    expect(t2.lastUpdatedAt).toBeNull();
  });
  it("waktu terakhir = yang terbaru di antara kedua lomba; terbaru di atas, yang belum mengirim menurut nama", () => {
    expect(page.teams.find((t) => t.teamId === "t1")!.lastUpdatedAt).toBe("2026-11-26T05:00:00Z");
    expect(page.teams.map((t) => t.teamId)).toEqual(["t1", "t3", "t2"]);
  });
});

describe("submissionsCsv", () => {
  const board = buildSubmissionsPage(teams, gates, subs).contests[0];
  it("kepala memuat judul dan deskripsi; sel dengan koma, kutip, dan baris baru dibungkus", () => {
    const csv = submissionsCsv(board);
    expect(csv.split("\n")[0]).toBe("tim,judul,deskripsi,link,jumlah_kirim,pertama_dikirim,terakhir_dikirim");
    // tim t3: kiriman lama tanpa judul dan deskripsi; nama tim berkutip
    expect(csv).toContain(
      '"Tim ""Naga"", Api",,,https://aistudio.google.com/apps/3,1,2026-11-26T03:00:00Z,2026-11-26T03:00:00Z\n',
    );
    // tim t1: deskripsi dua baris dengan koma dan kutip ganda
    expect(csv).toContain(
      'Tim Elang,Game Kucing,"Game platformer\nbaris dua, dengan ""kutip""",https://ai.studio/apps/1,2,2026-11-26T01:00:00Z,2026-11-26T02:00:00Z\n',
    );
    // tim yang belum mengirim ikut dengan kolom kosong
    expect(csv).toContain("Tim Banteng,,,,0,,\n");
  });
  it("nama berkas per lomba", () => {
    expect(submissionsFilename("website")).toBe("kiriman-website.csv");
  });
});
