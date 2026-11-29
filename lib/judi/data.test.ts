import { describe, expect, it } from "vitest";
import { mapAdmin, mapBoard, mapRound } from "./data";

const roundJson = {
  id: "r1",
  post_id: "p1",
  status: "running",
  target_benar: 5,
  step_bps: 1000,
  max_bps: 30000,
  min_bid: 10000,
  max_bid: 500000,
  note: null,
  created_at: "2026-11-28T00:00:00Z",
  started_at: "2026-11-28T00:01:00Z",
  settled_at: null,
  entries: [
    { team_id: "t1", team_name: "Tim 1", amount: 100000, correct_count: 3, pct_bps: 8000, payout: 80000, status: "active" },
  ],
};

describe("mapRound", () => {
  it("memetakan ronde dan pesertanya", () => {
    const r = mapRound(roundJson);
    expect(r).toMatchObject({ id: "r1", status: "running", targetBenar: 5, startedAt: "2026-11-28T00:01:00Z", settledAt: null });
    expect(r?.entries[0]).toEqual({
      teamId: "t1",
      teamName: "Tim 1",
      amount: 100000,
      correctCount: 3,
      pctBps: 8000,
      payout: 80000,
      status: "active",
    });
  });
  it("null bila tidak ada ronde", () => {
    expect(mapRound(null)).toBeNull();
    expect(mapRound({})).toBeNull();
  });
});

describe("mapBoard", () => {
  it("memetakan papan penjaga", () => {
    const b = mapBoard({
      post: { id: "p1", name: "Pos 9 · Judi", location: "Aula", is_open: true },
      config: { target_benar: 5, step_bps: 1000, max_bps: 30000, min_bid: 10000, max_bid: 500000, base_bps: 5000 },
      round: null,
      history: [{ id: "h1", settled_at: "x", teams: 2, total_bid: 150000, total_payout: 120000 }],
      server_now_ms: 5,
    });
    expect(b.round).toBeNull();
    expect(b.config.baseBps).toBe(5000);
    expect(b.history[0]).toEqual({ id: "h1", settledAt: "x", teams: 2, totalBid: 150000, totalPayout: 120000 });
    expect(b.post.isOpen).toBe(true);
  });
});

describe("mapAdmin", () => {
  it("memetakan ronde dengan nama pos dan ringkasan", () => {
    const a = mapAdmin({
      config: { target_benar: 5, step_bps: 1000, max_bps: 30000, min_bid: 10000, max_bid: 500000, base_bps: 5000 },
      posts: [],
      rounds: [{ ...roundJson, post_name: "Pos 9 · Judi" }],
      totals: { rounds_settled: 1, total_bid: 100, total_payout: 90, open_bid: 10 },
      server_now_ms: 1,
    });
    expect(a.rounds[0].postName).toBe("Pos 9 · Judi");
    expect(a.totals).toEqual({ roundsSettled: 1, totalBid: 100, totalPayout: 90, openBid: 10 });
  });
});
