import { describe, expect, it } from "vitest";
import { mapPayoutHistory } from "./payout-history";

const TEAM = "076c5a05-7636-4423-9832-3be25d4b8c13";

describe("mapPayoutHistory", () => {
  it("memetakan baris, total per tim, dan jumlah", () => {
    const h = mapPayoutHistory({
      rows: [
        { id: 7, team_id: TEAM, team_name: "Tim A", amount: 50000, note: "Juara 1", place: 1, created_at: "2026-12-03T05:00:00Z" },
        { id: 6, team_id: TEAM, team_name: "Tim A", amount: 20000, note: "  ", place: null, created_at: "2026-12-03T04:00:00Z" },
      ],
      totals: [{ team_id: TEAM, team_name: "Tim A", total: 70000, count: 2, last_at: "2026-12-03T05:00:00Z" }],
      grand_total: 70000,
      count: 2,
      limit: 200,
    });
    expect(h).toEqual({
      rows: [
        { id: 7, teamId: TEAM, teamName: "Tim A", amount: 50000, note: "Juara 1", place: 1, createdAt: "2026-12-03T05:00:00Z" },
        { id: 6, teamId: TEAM, teamName: "Tim A", amount: 20000, note: null, place: null, createdAt: "2026-12-03T04:00:00Z" },
      ],
      totals: [{ teamId: TEAM, teamName: "Tim A", total: 70000, count: 2, lastAt: "2026-12-03T05:00:00Z" }],
      grandTotal: 70000,
      count: 2,
    });
  });

  it("riwayat kosong tetap valid", () => {
    expect(mapPayoutHistory({ rows: [], totals: [], grand_total: 0, count: 0, limit: 200 })).toEqual({
      rows: [],
      totals: [],
      grandTotal: 0,
      count: 0,
    });
  });

  it("melewati baris rusak dan menolak bentuk yang tidak dikenal", () => {
    const h = mapPayoutHistory({
      rows: [{ id: "x", team_id: TEAM, amount: 1, created_at: "t" }, null, { id: 1, team_id: TEAM, amount: 5, created_at: "t" }],
      totals: [{ team_id: TEAM, total: "1" }],
      grand_total: 5,
    });
    expect(h?.rows.map((r) => r.id)).toEqual([1]);
    expect(h?.rows[0].teamName).toBe("Tim");
    expect(h?.totals).toEqual([]);
    expect(h?.count).toBe(1);
    expect(mapPayoutHistory(null)).toBeNull();
    expect(mapPayoutHistory([])).toBeNull();
    expect(mapPayoutHistory({ rows: [] })).toBeNull();
  });
});
