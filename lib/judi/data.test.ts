import { describe, expect, it } from "vitest";
import { mapAdmin, mapBoard, mapClaim, mapDisplay, mapPickResult, mapRound } from "./data";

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
      claimedAt: null,
    });
  });
  it("memetakan kolom ronde kartu", () => {
    const r = mapRound({
      ...roundJson,
      mode: "cards",
      duration_sec: 300,
      ends_at: "2026-11-28T00:06:00Z",
      cards_open: false,
      shuffle_seq: 2,
      cards_ready: true,
      memorize_sec: 25,
      memorize_ends_at: "2026-11-28T00:00:25Z",
      memorize_done: false,
      max_players: 4,
      first_team_id: "t1",
      turn_team_id: "t2",
      matched: [{ slot: 4, team_id: "t1" }, { slot: 9, team_id: "t1" }],
      entries: [{ ...roundJson.entries[0], status: "settled", claimed_at: "2026-11-28T00:09:00Z" }],
    });
    expect(r).toMatchObject({ mode: "cards", durationSec: 300, endsAt: "2026-11-28T00:06:00Z", shuffleSeq: 2, cardsReady: true, memorizeSec: 25, memorizeEndsAt: "2026-11-28T00:00:25Z", memorizeDone: false, maxPlayers: 4, firstTeamId: "t1", turnTeamId: "t2" });
    expect(r?.matched).toEqual([{ slot: 4, teamId: "t1" }, { slot: 9, teamId: "t1" }]);
    expect(r?.entries[0].claimedAt).toBe("2026-11-28T00:09:00Z");
  });
  it("ronde lama tanpa kolom kartu dianggap mode manual", () => {
    expect(mapRound(roundJson)).toMatchObject({ mode: "manual", durationSec: null, endsAt: null, cardsReady: false, memorizeEndsAt: null, memorizeDone: false, firstTeamId: null, turnTeamId: null, matched: [] });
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
    expect(b.lastSettled).toBeNull();
    expect(b.unclaimed).toEqual([]);
    expect(b.config.baseBps).toBe(5000);
    expect(b.history[0]).toEqual({ id: "h1", settledAt: "x", teams: 2, totalBid: 150000, totalPayout: 120000 });
    expect(b.post.isOpen).toBe(true);
  });
  it("memetakan hasil yang belum diambil dan ronde selesai terakhir", () => {
    const b = mapBoard({
      post: { id: "p1", name: "Pos 9 · Judi", location: "Aula", is_open: true },
      config: { target_benar: 5, step_bps: 1000, max_bps: 30000, min_bid: 10000, max_bid: 500000, base_bps: 5000, mode: "cards", card_duration_sec: 300 },
      round: null,
      last_settled: { ...roundJson, status: "settled" },
      unclaimed: [{ team_id: "t1", team_name: "Tim 1", round_id: "r1", amount: 100000, correct_count: 2, pct_bps: 7000, payout: 70000 }],
      history: [],
      server_now_ms: 5,
    });
    expect(b.config).toMatchObject({ mode: "cards", cardDurationSec: 300 });
    expect(b.lastSettled?.status).toBe("settled");
    expect(b.unclaimed).toEqual([
      { teamId: "t1", teamName: "Tim 1", roundId: "r1", amount: 100000, correctCount: 2, pctBps: 7000, payout: 70000 },
    ]);
  });
});

describe("mapClaim", () => {
  it("memetakan hasil pencairan", () => {
    const c = mapClaim({
      team_id: "t1",
      team_name: "Tim 1",
      cash: 170000,
      total: 70000,
      items: [{ round_id: "r1", amount: 100000, correct_count: 2, pct_bps: 7000, payout: 70000 }],
    });
    expect(c).toEqual({
      teamId: "t1",
      teamName: "Tim 1",
      cash: 170000,
      total: 70000,
      items: [{ roundId: "r1", amount: 100000, correctCount: 2, pctBps: 7000, payout: 70000 }],
    });
  });
});

describe("mapPickResult", () => {
  it("memetakan {pair, round}", () => {
    const r = mapPickResult({ pair: true, round: roundJson });
    expect(r?.pair).toBe(true);
    expect(r?.round.id).toBe("r1");
  });
  it("null bila ronde tidak ada", () => {
    expect(mapPickResult({ pair: false, round: null })).toBeNull();
  });
});

describe("mapDisplay", () => {
  it("selalu 52 slot berurutan; wajah hanya bila dikirim", () => {
    const d = mapDisplay({
      phase: "running",
      round_id: "r1",
      teams: 2,
      mode: "cards",
      shuffle_seq: 3,
      cards_open: false,
      ends_at: "2026-12-01T10:05:00Z",
      time_up: false,
      pick: { id: 7, slots: [4, 9], is_pair: false },
      slots: [
        { slot: 1, card: null, matched: false },
        { slot: 2, card: 13, matched: true },
      ],
      server_now_ms: 99,
    });
    expect(d.slots).toHaveLength(52);
    expect(d.slots.map((s) => s.slot)).toEqual(Array.from({ length: 52 }, (_, i) => i + 1));
    expect(d.slots[0]).toEqual({ slot: 1, card: null, matched: false });
    expect(d.slots[1]).toEqual({ slot: 2, card: 13, matched: true });
    expect(d.slots[2]).toEqual({ slot: 3, card: null, matched: false });
    expect(d).toMatchObject({ phase: "running", roundId: "r1", teams: 2, shuffleSeq: 3, timeUp: false, serverNowMs: 99 });
    expect(d.pick).toEqual({ id: 7, slots: [4, 9], isPair: false });
  });
  it("data kosong atau rusak jatuh ke keadaan diam", () => {
    const d = mapDisplay({});
    expect(d.phase).toBe("idle");
    expect(d.pick).toBeNull();
    expect(d.teams).toBe(0);
    expect(d.slots).toHaveLength(52);
    expect(d.slots.every((s) => s.card === null && !s.matched)).toBe(true);
    expect(mapDisplay({ phase: "bogus" }).phase).toBe("idle");
  });
});

describe("mapAdmin", () => {
  it("memetakan ronde dengan nama pos dan ringkasan", () => {
    const a = mapAdmin({
      config: { target_benar: 5, step_bps: 1000, max_bps: 30000, min_bid: 10000, max_bid: 500000, base_bps: 5000 },
      posts: [],
      rounds: [{ ...roundJson, post_name: "Pos 9 · Judi" }],
      totals: { rounds_settled: 1, total_bid: 100, total_payout: 90, open_bid: 10, unclaimed_payout: 40, unclaimed_teams: 2 },
      server_now_ms: 1,
    });
    expect(a.rounds[0].postName).toBe("Pos 9 · Judi");
    expect(a.posts).toEqual([]);
    expect(a.rememberCardPostId).toBeNull();
    expect(a.totals).toEqual({ roundsSettled: 1, totalBid: 100, totalPayout: 90, openBid: 10, unclaimedPayout: 40, unclaimedTeams: 2 });
  });
});

describe("pos Remember Card (admin) dan konfigurasi", () => {
  it("memetakan daftar pos rally dengan penanda dan pos terpilih", () => {
    const a = mapAdmin({
      config: { target_benar: 5, step_bps: 1000, max_bps: 30000, min_bid: 10000, max_bid: 500000, base_bps: 5000, mode: "cards", card_duration_sec: 300, max_players: 3, memorize_sec: 45 },
      posts: [
        { id: "p1", name: "Pos 1", location: "A", is_open: true, is_remember_card: false, has_guard: true },
        { id: "p2", name: "Pos 2", location: "B", is_open: false, is_remember_card: true, has_guard: true },
      ],
      remember_card_post_id: "p2",
      rounds: [],
      totals: {},
      server_now_ms: 1,
    });
    expect(a.posts.map((p) => [p.id, p.isRememberCard, p.hasGuard])).toEqual([
      ["p1", false, true],
      ["p2", true, true],
    ]);
    expect(a.rememberCardPostId).toBe("p2");
    expect(a.config).toMatchObject({ maxPlayers: 3, memorizeSec: 45 });
  });
  it("layar: batas waktu mengingat dipetakan; kosong = null", () => {
    expect(mapDisplay({ memorize_ends_at: "2026-12-02T10:00:30Z" }).memorizeEndsAt).toBe("2026-12-02T10:00:30Z");
    expect(mapDisplay({}).memorizeEndsAt).toBeNull();
  });
});
