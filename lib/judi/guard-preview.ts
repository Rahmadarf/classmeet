import type { JudiBoard, JudiEntry, JudiRound } from "./view";

/** Keadaan contoh papan penjaga Remember Card untuk pratinjau tata letak /dev/guard-remember-card (hanya pengembangan, tanpa database). */
export const GUARD_PREVIEW_STATES = ["empty", "lobby", "running", "settled"] as const;
export type GuardPreviewState = (typeof GUARD_PREVIEW_STATES)[number];

const entry = (teamId: string, teamName: string, amount: number, correctCount: number, settled = false): JudiEntry => ({
  teamId,
  teamName,
  amount,
  correctCount,
  pctBps: 7500 + correctCount * 1250,
  payout: Math.floor((amount * (7500 + correctCount * 1250)) / 10_000),
  status: settled ? "settled" : "active",
  claimedAt: null,
});

export function buildGuardPreview(state: GuardPreviewState, nowMs: number): JudiBoard {
  const config = {
    targetBenar: 2,
    stepBps: 1250,
    maxBps: 20_000,
    minBid: 1000,
    maxBid: 200_000,
    baseBps: 7500,
    mode: "cards" as const,
    cardDurationSec: 300,
    maxPlayers: 3,
    memorizeSec: 30,
  };
  const entries = [
    entry("t1", "Angkatan Bersenjata RI", 50_000, state === "running" ? 3 : 2, state === "settled"),
    entry("t2", "Parade Sepur", 25_000, state === "running" ? 1 : 0, state === "settled"),
    entry("t3", "Air Panas", 100_000, state === "running" ? 2 : 1, state === "settled"),
  ];
  const base: Omit<JudiRound, "id" | "status" | "entries"> = {
    postId: "p1",
    targetBenar: config.targetBenar,
    stepBps: config.stepBps,
    maxBps: config.maxBps,
    minBid: config.minBid,
    maxBid: config.maxBid,
    note: null,
    createdAt: new Date(nowMs - 600_000).toISOString(),
    startedAt: state === "lobby" ? null : new Date(nowMs - 90_000).toISOString(),
    settledAt: state === "settled" ? new Date(nowMs - 5_000).toISOString() : null,
    mode: "cards",
    durationSec: config.cardDurationSec,
    endsAt: state === "running" ? new Date(nowMs + 210_000).toISOString() : null,
    cardsOpen: false,
    shuffleSeq: 1,
    cardsReady: true,
    memorizeSec: config.memorizeSec,
    memorizeEndsAt: null,
    memorizeDone: true,
    maxPlayers: config.maxPlayers,
    firstTeamId: "t1",
    turnTeamId: state === "running" ? "t2" : null,
    matched: state === "running" ? [1, 14, 27, 40, 9, 22].map((slot, i) => ({ slot, teamId: ["t1", "t1", "t1", "t3", "t3", "t2"][i] })) : [],
  };
  const round: JudiRound = {
    ...base,
    id: "r1",
    status: state === "running" ? "running" : state === "settled" ? "settled" : "lobby",
    entries: state === "empty" ? [] : entries,
  };
  return {
    post: { id: "p1", name: "Pos 4 · Remember Card", location: "Aula", isOpen: state === "lobby" || state === "empty" },
    config,
    round: state === "settled" || state === "empty" ? null : round,
    lastSettled: state === "settled" ? round : null,
    unclaimed: state === "settled" ? entries.map((e) => ({ teamId: e.teamId, teamName: e.teamName, roundId: "r1", amount: e.amount, correctCount: e.correctCount, pctBps: e.pctBps, payout: e.payout })) : [],
    history: [],
    serverNowMs: nowMs,
  };
}
