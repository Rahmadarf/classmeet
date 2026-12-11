import { describe, expect, it } from "vitest";
import {
  claimedCount,
  derivePhase,
  hasTimer,
  isFull,
  mapRallyResult,
  mapRallyState,
  nextPlace,
  placedCount,
  placeLabel,
  placeTag,
  secToMinutes,
  winnersComplete,
  winnersOf,
  type RallyRound,
  type RallyState,
} from "./round";

const teamJson = (id: string, place: number | null, prize: number | null, claimed = false) => ({
  team_id: id,
  team_name: `Tim ${id}`,
  place,
  prize,
  claimed_at: claimed ? "2026-12-03T10:00:00Z" : null,
  joined_at: "2026-12-03T09:00:00Z",
});

const roundJson = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  status: "lobby",
  max_teams: 3,
  duration_sec: 120,
  prize_amounts: [50000, 20000],
  started_at: null,
  ends_at: null,
  winner_slots: 2,
  teams: [teamJson("a", null, null), teamJson("b", null, null)],
  ...over,
});

const stateJson = (over: Record<string, unknown> = {}, round: unknown = null) => ({
  post: {
    id: "p1",
    name: "Pos 1 · Uji",
    location: "Lapangan",
    is_open: true,
    max_teams: 3,
    duration_sec: 120,
    prize_amounts: [50000, 20000],
    configured: true,
  },
  game_state: "open",
  round,
  server_now_ms: 1_000_000,
  ...over,
});

function state(over: Record<string, unknown> = {}, round: unknown = null): RallyState {
  const s = mapRallyState(stateJson(over, round) as never);
  if (!s) throw new Error("state tidak terpetakan");
  return s;
}

describe("mapRallyState", () => {
  it("memetakan pos tanpa ronde", () => {
    const s = state();
    expect(s.round).toBeNull();
    expect(s.post).toMatchObject({ id: "p1", open: true, maxTeams: 3, durationSec: 120, configured: true });
    expect(s.post.prizeAmounts).toEqual([50000, 20000]);
    expect(s.gameState).toBe("open");
    expect(s.serverNowMs).toBe(1_000_000);
  });

  it("pos belum dikonfigurasi: aturan null", () => {
    const s = state({
      post: { id: "p2", name: "Pos 2", location: "X", is_open: false, max_teams: null, duration_sec: null, prize_amounts: null, configured: false },
    });
    expect(s.post).toMatchObject({ maxTeams: null, durationSec: null, prizeAmounts: null, configured: false });
  });

  it("memetakan ronde, tim, juara, dan klaim", () => {
    const s = state(
      {},
      roundJson({
        status: "running",
        ends_at: "2026-12-03T10:02:00Z",
        teams: [teamJson("a", 1, 50000, true), teamJson("b", 2, 20000), teamJson("c", null, null)],
      }),
    );
    expect(s.round?.status).toBe("running");
    expect(s.round?.teams).toHaveLength(3);
    expect(s.round?.teams[0]).toMatchObject({ teamId: "a", place: 1, prize: 50000, claimed: true });
    expect(s.round?.teams[2]).toMatchObject({ place: null, prize: null, claimed: false });
  });

  it("status game tak dikenal jatuh ke setup; masukan rusak menghasilkan null", () => {
    expect(state({ game_state: "aneh" }).gameState).toBe("setup");
    expect(mapRallyState(null)).toBeNull();
    expect(mapRallyState({} as never)).toBeNull();
    expect(mapRallyState("x" as never)).toBeNull();
  });
});

describe("mapRallyResult", () => {
  it("memetakan tim, tanda scan ulang, klaim, dan ronde tertutup", () => {
    const r = mapRallyResult({
      state: stateJson(),
      team: { team_id: "a", team_name: "Tim A" },
      already: true,
      closed: true,
      claim: { team_id: "a", team_name: "Tim A", place: 1, amount: 50000, cash: 51000 },
    } as never);
    expect(r?.team).toEqual({ teamId: "a", teamName: "Tim A" });
    expect(r?.already).toBe(true);
    expect(r?.closed).toBe(true);
    expect(r?.claim).toEqual({ teamId: "a", teamName: "Tim A", place: 1, amount: 50000, cash: 51000 });
  });

  it("tanpa keterangan tambahan: nilai bawaan", () => {
    const r = mapRallyResult({ state: stateJson() } as never);
    expect(r).toMatchObject({ team: null, already: false, claim: null, closed: false });
    expect(mapRallyResult({} as never)).toBeNull();
  });
});

describe("turunan ronde", () => {
  const round = (teams: RallyRound["teams"], over: Partial<RallyRound> = {}): RallyRound => ({
    id: "r",
    status: "running",
    maxTeams: 3,
    durationSec: 60,
    prizeAmounts: [100, 50],
    startedAt: null,
    endsAt: null,
    winnerSlots: 2,
    teams,
    ...over,
  });
  const t = (id: string, place: number | null, claimed = false) => ({
    teamId: id,
    teamName: id,
    place,
    prize: place ? 10 : null,
    claimed,
  });

  it("menghitung juara, klaim, dan juara berikutnya", () => {
    const r = round([t("a", 2), t("b", 1, true), t("c", null)]);
    expect(placedCount(r)).toBe(2);
    expect(claimedCount(r)).toBe(1);
    expect(winnersComplete(r)).toBe(true);
    expect(nextPlace(r)).toBeNull();
    expect(winnersOf(r).map((x) => x.teamId)).toEqual(["b", "a"]);
  });

  it("juara berikutnya berurutan mulai dari 1", () => {
    expect(nextPlace(round([t("a", null), t("b", null)]))).toBe(1);
    expect(nextPlace(round([t("a", 1), t("b", null)]))).toBe(2);
  });

  it("isFull memakai kuota ronde, atau kuota pos bila belum ada ronde", () => {
    const s = state();
    expect(isFull(round([t("a", null), t("b", null)]), s.post)).toBe(false);
    expect(isFull(round([t("a", null), t("b", null), t("c", null)]), s.post)).toBe(true);
    expect(isFull(null, s.post)).toBe(false);
  });

  it("hasTimer mengikuti batas waktu ronde", () => {
    const r = round([t("a", null)]);
    expect(hasTimer(r)).toBe(true);
    expect(hasTimer({ ...r, durationSec: null })).toBe(false);
  });

  it("label dan pembulatan menit", () => {
    expect(placeLabel(3)).toBe("Juara 3");
    expect(placeTag(3)).toBe("#3");
    expect(secToMinutes(60)).toBe(1);
    expect(secToMinutes(61)).toBe(2);
    expect(secToMinutes(5)).toBe(1);
  });
});

describe("derivePhase", () => {
  it("pos belum dikonfigurasi", () => {
    const s = state({
      post: { id: "p", name: "x", location: "y", is_open: false, max_teams: null, duration_sec: null, prize_amounts: null, configured: false },
    });
    expect(derivePhase(s, null)).toBe("unconfigured");
  });

  it("game belum berjalan: tidak aktif; open/paused tanpa ronde: lobi", () => {
    expect(derivePhase(state({ game_state: "setup" }), null)).toBe("inactive");
    expect(derivePhase(state({ game_state: "finished" }), null)).toBe("inactive");
    expect(derivePhase(state({ game_state: "open" }), null)).toBe("lobby");
    expect(derivePhase(state({ game_state: "paused" }), null)).toBe("lobby");
  });

  it("lobi: belum penuh = lobi, penuh = full", () => {
    expect(derivePhase(state({}, roundJson()), null)).toBe("lobby");
    const full = roundJson({ teams: [teamJson("a", null, null), teamJson("b", null, null), teamJson("c", null, null)] });
    expect(derivePhase(state({}, full), null)).toBe("full");
  });

  it("berjalan: timer jalan, lalu waktu habis, lalu klaim saat juara lengkap", () => {
    const running = roundJson({ status: "running", ends_at: "2026-12-03T10:02:00Z", teams: [teamJson("a", null, null), teamJson("b", null, null)] });
    expect(derivePhase(state({}, running), 30_000)).toBe("running");
    expect(derivePhase(state({}, running), 0)).toBe("judging");
    const complete = roundJson({
      status: "running",
      ends_at: "2026-12-03T10:02:00Z",
      teams: [teamJson("a", 1, 50000), teamJson("b", 2, 20000), teamJson("c", null, null)],
    });
    expect(derivePhase(state({}, complete), 0)).toBe("claiming");
    // sebelum waktu habis, juara lengkap tidak mungkin; tetap running
    expect(derivePhase(state({}, complete), 5_000)).toBe("running");
  });

  it("pos tanpa timer: berjalan langsung masuk penentuan juara, lalu klaim", () => {
    const racing = roundJson({
      status: "running",
      duration_sec: null,
      ends_at: null,
      teams: [teamJson("a", null, null), teamJson("b", null, null), teamJson("c", null, null)],
    });
    expect(derivePhase(state({}, racing), null)).toBe("judging");
    expect(mapRallyState(stateJson({}, racing) as never)?.round?.durationSec).toBeNull();
    const done = roundJson({
      status: "running",
      duration_sec: null,
      ends_at: null,
      teams: [teamJson("a", 1, 50000), teamJson("b", 2, 20000), teamJson("c", null, null)],
    });
    expect(derivePhase(state({}, done), null)).toBe("claiming");
  });

  it("ronde berjalan tetap tampil walau game dijeda atau selesai", () => {
    const running = roundJson({ status: "running", ends_at: "2026-12-03T10:02:00Z" });
    expect(derivePhase(state({ game_state: "paused" }, running), 1000)).toBe("running");
    expect(derivePhase(state({ game_state: "finished" }, running), 0)).toBe("judging");
  });

  it("lobi saat game bukan open/paused: tidak aktif", () => {
    expect(derivePhase(state({ game_state: "finished" }, roundJson()), null)).toBe("inactive");
  });
});
