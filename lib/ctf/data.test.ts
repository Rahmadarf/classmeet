import { describe, expect, it } from "vitest";
import type { Json } from "@/lib/supabase/database.types";
import {
  fetchCtfHome,
  mapAnnouncements,
  mapChallengeDetail,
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
  elapsed_sec: 120,
  total_sec: 10800,
  remaining_sec: 10680,
  server_now_ms: 1_700_000_000_000,
  phase: { id: 1, name: "Warm-up", hints_free: true, starts_sec: 0, ends_in_sec: 1680 },
  phases: [{ id: 1, name: "Warm-up", duration_min: 30, hints_free: true, starts_sec: 0 }],
  me: { rank: 3, score: 100, solved: 1 },
};

describe("pemetaan jam", () => {
  it("memetakan snake_case ke camelCase termasuk fase dan skor sendiri", () => {
    const c = mapClock(clockJson);
    expect(c.state).toBe("open");
    expect(c.remainingSec).toBe(10680);
    expect(c.phase).toEqual({ id: 1, name: "Warm-up", hintsFree: true, endsInSec: 1680 });
    expect(c.phases[0]).toMatchObject({ durationMin: 30, hintsFree: true });
    expect(c.me).toEqual({ rank: 3, score: 100, solved: 1 });
  });
  it("tanpa fase/skor memberi null", () => {
    const c = mapClock({ state: "setup", raw_state: "setup", phases: [] });
    expect(c.phase).toBeNull();
    expect(c.me).toBeNull();
    expect(c.elapsedSec).toBe(0);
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
  };
  it("memuat semua bagian", async () => {
    const r = await fetchCtfHome(fakeClient(all));
    expect(r?.clock.state).toBe("open");
    expect(r?.challenges).toEqual([]);
  });
  it("null bila salah satu RPC gagal", async () => {
    const r = await fetchCtfHome(fakeClient({ ...all, ctf_leaderboard: { data: null, error: { message: "forbidden" } } }));
    expect(r).toBeNull();
  });
});
