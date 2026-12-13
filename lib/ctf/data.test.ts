import { describe, expect, it } from "vitest";
import type { Json } from "@/lib/supabase/database.types";
import {
  fetchCtfDisplay,
  fetchCtfHome,
  mapActivity,
  mapAnnouncements,
  mapChallengeDetail,
  mapChallengeItem,
  mapClock,
  mapLeaderboard,
} from "./data";

type RpcResult = { data: Json | null; error: { message: string } | null };

/** Klien palsu: `rpc(nama)` mengembalikan hasil yang disiapkan. */
function fakeClient(results: Record<string, RpcResult>) {
  return {
    rpc: (name: string) => Promise.resolve(results[name] ?? { data: null, error: { message: "tak ada" } }),
  } as never;
}

const clockJson: Json = {
  state: "open",
  raw_state: "open",
  started_at: "2026-11-27T01:00:00Z",
  elapsed_sec: 120,
  total_sec: 10800,
  remaining_sec: 10680,
  server_now_ms: 1_700_000_000_000,
  phase: { id: 1, name: "Warm-up", hints_free: true, starts_sec: 0, ends_in_sec: 1680 },
  phases: [{ id: 1, name: "Warm-up", duration_min: 30, hints_free: true, starts_sec: 0 }],
  me: { rank: 3, score: 100, solved: 1 },
  frozen: true,
  frozen_at: "2026-11-27T02:00:00Z",
  scoring: { decay_pct: 10, floor_pct: 40, first_blood_pct: 25 },
};

describe("pemetaan jam", () => {
  it("memetakan snake_case ke camelCase termasuk fase dan skor sendiri", () => {
    const c = mapClock(clockJson);
    expect(c.state).toBe("open");
    expect(c.remainingSec).toBe(10680);
    expect(c.startedAt).toBe("2026-11-27T01:00:00Z");
    expect(c.phase).toEqual({ id: 1, name: "Warm-up", hintsFree: true, endsInSec: 1680 });
    expect(c.phases[0]).toMatchObject({ durationMin: 30, hintsFree: true });
    expect(c.me).toEqual({ rank: 3, score: 100, solved: 1 });
    expect(c.frozen).toBe(true);
    expect(c.frozenAt).toBe("2026-11-27T02:00:00Z");
    expect(c.scoring).toEqual({ decayPct: 10, floorPct: 40, firstBloodPct: 25 });
  });
  it("tanpa fase/skor memberi null, tanpa beku dan parameter skor bawaan", () => {
    const c = mapClock({ state: "setup", raw_state: "setup", phases: [] });
    expect(c.phase).toBeNull();
    expect(c.me).toBeNull();
    expect(c.elapsedSec).toBe(0);
    expect(c.frozen).toBe(false);
    expect(c.frozenAt).toBeNull();
    expect(c.startedAt).toBeNull();
    expect(c.scoring).toEqual({ decayPct: 8, floorPct: 50, firstBloodPct: 20 });
  });
});

describe("pemetaan detail challenge", () => {
  it("isi hint hanya ada untuk yang sudah dibuka", () => {
    const d = mapChallengeDetail({
      id: "c",
      title: "T",
      category: "logic",
      difficulty: "easy",
      points: 100,
      description: "d",
      instructions: "i",
      kind: "choice",
      config: { options: ["a", "b"] },
      attachments: [{ url: "/ctf/a.png", label: "gambar" }],
      solved: false,
      attempts: 2,
      hints: [
        { level: 1, cost: 0, unlocked: true, cost_paid: 0, body: "satu" },
        { level: 2, cost: 20, unlocked: false, cost_paid: null, body: null },
      ],
    });
    expect(d.options).toEqual(["a", "b"]);
    expect(d.attachments).toEqual([{ url: "/ctf/a.png", label: "gambar" }]);
    expect(d.hints[0]).toMatchObject({ unlocked: true, body: "satu", costPaid: 0 });
    expect(d.hints[1]).toMatchObject({ unlocked: false, body: null, costPaid: null, cost: 20 });
    expect(d.attempts).toBe(2);
  });
});

describe("pemetaan soal berantai dan skor dinamis", () => {
  it("daftar: alasan terkunci, prasyarat, solve_count, points_now", () => {
    const c = mapChallengeItem({
      id: "x",
      title: "Dua",
      category: "crypto",
      difficulty: "medium",
      points: 300,
      kind: "text",
      status: "locked",
      lock_reason: "chain",
      solve_count: 2,
      points_now: 252,
      requires: [{ id: "a", title: "Satu", solved: false }],
    });
    expect(c).toMatchObject({ status: "locked", lockReason: "chain", solveCount: 2, pointsNow: 252, points: 300 });
    expect(c.requires).toEqual([{ id: "a", title: "Satu", solved: false }]);
  });
  it("points_now tidak ada: memakai poin dasar; lock_reason tidak dikenal: null", () => {
    const c = mapChallengeItem({ id: "x", points: 100, lock_reason: "aneh" });
    expect(c.pointsNow).toBe(100);
    expect(c.lockReason).toBeNull();
    expect(c.requires).toEqual([]);
  });
  it("detail: urutan solve, bonus, soal yang dibuka", () => {
    const d = mapChallengeDetail({ id: "c", solved: true, solve_rank: 1, bonus_points: 20, solve_count: 3, points_now: 84, unlocks: [{ id: "n", title: "Lanjut" }] });
    expect(d).toMatchObject({ solveRank: 1, bonusPoints: 20, solveCount: 3, pointsNow: 84 });
    expect(d.unlocks).toEqual([{ id: "n", title: "Lanjut" }]);
  });
  it("feed aktivitas", () => {
    expect(
      mapActivity([
        { key: "t:c", team_id: "t", team: "Tim 1", challenge_id: "c", challenge: "Soal", points_awarded: 120, bonus_points: 20, solve_rank: 1, first_blood: true, solved_at: "z" },
      ]),
    ).toEqual([
      { key: "t:c", teamId: "t", team: "Tim 1", challengeId: "c", challenge: "Soal", pointsAwarded: 120, bonusPoints: 20, solveRank: 1, firstBlood: true, solvedAt: "z" },
    ]);
    expect(mapActivity(null)).toEqual([]);
  });
});

describe("pemetaan papan", () => {
  it("peringkat dan pengumuman", () => {
    expect(mapLeaderboard([{ rank: 1, team_id: "t", name: "A", score: 5, solved: 1, last_at: null, is_me: true }])).toEqual([
      { rank: 1, teamId: "t", name: "A", score: 5, solved: 1, lastAt: null, isMe: true },
    ]);
    expect(mapAnnouncements([{ id: 4, body: "Halo", created_at: "t" }])).toEqual([{ id: 4, body: "Halo", createdAt: "t" }]);
    expect(mapLeaderboard(null)).toEqual([]);
  });
});

describe("fetchCtfHome", () => {
  const ok = (data: Json): RpcResult => ({ data, error: null });
  const all = {
    ctf_get_state: ok(clockJson),
    ctf_list_challenges: ok([]),
    ctf_leaderboard: ok([]),
    ctf_list_announcements: ok([]),
    ctf_activity: ok([]),
  };
  it("memuat semua bagian", async () => {
    const r = await fetchCtfHome(fakeClient(all));
    expect(r?.clock.state).toBe("open");
    expect(r?.challenges).toEqual([]);
    expect(r?.activity).toEqual([]);
  });
  it("layar publik memuat jam, papan skor, feed, pengumuman", async () => {
    const r = await fetchCtfDisplay(fakeClient(all));
    expect(r?.clock.frozen).toBe(true);
    expect(r?.leaderboard).toEqual([]);
    expect(r?.activity).toEqual([]);
    expect(r?.announcements).toEqual([]);
    expect(await fetchCtfDisplay(fakeClient({ ...all, ctf_activity: { data: null, error: { message: "forbidden" } } }))).toBeNull();
  });
  it("null bila salah satu RPC gagal", async () => {
    const r = await fetchCtfHome(fakeClient({ ...all, ctf_leaderboard: { data: null, error: { message: "forbidden" } } }));
    expect(r).toBeNull();
  });
});
