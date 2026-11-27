import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import type {
  AdminChallengeDetail,
  AdminChallengeRow,
  AdminResults,
  AdminSubmissionRow,
  Announcement,
  Attachment,
  ChallengeDetail,
  ChallengeItem,
  ChallengeState,
  CtfCategory,
  CtfClock,
  CtfDifficulty,
  CtfKind,
  CtfState,
  CtfStatus,
  HintView,
  LeaderRow,
} from "./view";

type Db = SupabaseClient<Database>;
type Obj = Record<string, unknown>;

/**
 * Semua RPC CTF mengembalikan jsonb; di sini dipetakan ke bentuk camelCase. Seperti fetch lain di lib/*\/data.ts,
 * fungsi `fetchX` tidak pernah melempar: null berarti gagal dimuat. Isi dari database dipercaya bentuknya, jadi
 * pemetaan hanya memberi nilai bawaan yang aman bila ada kolom kosong.
 */
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const int = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);
const intOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : int(v));
const bool = (v: unknown): boolean => v === true;

export function mapClock(j: Json): CtfClock {
  const o = obj(j);
  const phase = o.phase ? obj(o.phase) : null;
  const me = o.me ? obj(o.me) : null;
  return {
    state: str(o.state) as CtfState,
    rawState: str(o.raw_state) as CtfState,
    elapsedSec: int(o.elapsed_sec),
    totalSec: int(o.total_sec),
    remainingSec: int(o.remaining_sec),
    serverNowMs: int(o.server_now_ms),
    phase: phase
      ? { id: int(phase.id), name: str(phase.name), hintsFree: bool(phase.hints_free), endsInSec: int(phase.ends_in_sec) }
      : null,
    phases: arr(o.phases).map((p) => ({
      id: int(p.id),
      name: str(p.name),
      durationMin: int(p.duration_min),
      hintsFree: bool(p.hints_free),
      startsSec: int(p.starts_sec),
    })),
    me: me ? { rank: int(me.rank), score: int(me.score), solved: int(me.solved) } : null,
  };
}

export function mapChallengeItem(o: Obj): ChallengeItem {
  return {
    id: str(o.id),
    title: str(o.title),
    category: str(o.category) as CtfCategory,
    difficulty: str(o.difficulty) as CtfDifficulty,
    points: int(o.points),
    kind: str(o.kind) as CtfKind,
    phaseId: intOrNull(o.phase_id),
    phaseName: strOrNull(o.phase_name),
    status: str(o.status) as ChallengeState,
    solvedAt: strOrNull(o.solved_at),
    pointsAwarded: intOrNull(o.points_awarded),
    hintsTotal: int(o.hints_total),
    hintsUnlocked: int(o.hints_unlocked),
  };
}

const mapAttachments = (v: unknown): Attachment[] => arr(v).map((a) => ({ url: str(a.url), label: str(a.label) }));
const mapOptions = (config: unknown): string[] => {
  const o = obj(config).options;
  return Array.isArray(o) ? o.map(String) : [];
};

export function mapChallengeDetail(j: Json): ChallengeDetail {
  const o = obj(j);
  return {
    id: str(o.id),
    title: str(o.title),
    category: str(o.category) as CtfCategory,
    difficulty: str(o.difficulty) as CtfDifficulty,
    points: int(o.points),
    description: str(o.description),
    instructions: str(o.instructions),
    kind: str(o.kind) as CtfKind,
    options: mapOptions(o.config),
    attachments: mapAttachments(o.attachments),
    solved: bool(o.solved),
    pointsAwarded: intOrNull(o.points_awarded),
    solvedAt: strOrNull(o.solved_at),
    attempts: int(o.attempts),
    hints: arr(o.hints).map(
      (h): HintView => ({
        level: int(h.level),
        cost: int(h.cost),
        unlocked: bool(h.unlocked),
        costPaid: intOrNull(h.cost_paid),
        body: strOrNull(h.body),
      }),
    ),
  };
}

export function mapLeaderboard(j: Json): LeaderRow[] {
  return arr(j).map((r) => ({
    rank: int(r.rank),
    teamId: str(r.team_id),
    name: str(r.name),
    score: int(r.score),
    solved: int(r.solved),
    lastAt: strOrNull(r.last_at),
    isMe: bool(r.is_me),
  }));
}

export function mapAnnouncements(j: Json): Announcement[] {
  return arr(j).map((a) => ({ id: int(a.id), body: str(a.body), createdAt: str(a.created_at) }));
}

/** Data dashboard tim: jam, daftar challenge, peringkat, pengumuman. */
export type CtfHomeData = {
  clock: CtfClock;
  challenges: ChallengeItem[];
  leaderboard: LeaderRow[];
  announcements: Announcement[];
};

export async function fetchCtfHome(supabase: Db): Promise<CtfHomeData | null> {
  const [clock, list, board, ann] = await Promise.all([
    supabase.rpc("ctf_get_state"),
    supabase.rpc("ctf_list_challenges"),
    supabase.rpc("ctf_leaderboard"),
    supabase.rpc("ctf_list_announcements", { p_limit: 10 }),
  ]);
  if (clock.error || list.error || board.error || ann.error) return null;
  return {
    clock: mapClock(clock.data),
    challenges: arr(list.data).map(mapChallengeItem),
    leaderboard: mapLeaderboard(board.data),
    announcements: mapAnnouncements(ann.data),
  };
}

/** Halaman detail: jam (untuk status submit) dan isi challenge. null bila gagal (mis. terkunci atau belum mulai). */
export type CtfChallengePage = { clock: CtfClock; detail: ChallengeDetail };

export async function fetchCtfChallenge(supabase: Db, id: string): Promise<CtfChallengePage | null> {
  const [clock, detail] = await Promise.all([
    supabase.rpc("ctf_get_state"),
    supabase.rpc("ctf_get_challenge", { p_id: id }),
  ]);
  if (clock.error || detail.error) return null;
  return { clock: mapClock(clock.data), detail: mapChallengeDetail(detail.data) };
}

export type CtfLeaderboardPage = { clock: CtfClock; leaderboard: LeaderRow[] };

export async function fetchCtfLeaderboard(supabase: Db): Promise<CtfLeaderboardPage | null> {
  const [clock, board] = await Promise.all([supabase.rpc("ctf_get_state"), supabase.rpc("ctf_leaderboard")]);
  if (clock.error || board.error) return null;
  return { clock: mapClock(clock.data), leaderboard: mapLeaderboard(board.data) };
}

// ----------------------------------------------------------- admin

export type AdminCtfOverview = { clock: CtfClock; leaderboard: LeaderRow[]; announcements: Announcement[] };

export async function fetchAdminCtfOverview(supabase: Db): Promise<AdminCtfOverview | null> {
  const [clock, board, ann] = await Promise.all([
    supabase.rpc("ctf_get_state"),
    supabase.rpc("ctf_leaderboard"),
    supabase.rpc("ctf_list_announcements", { p_limit: 20 }),
  ]);
  if (clock.error || board.error || ann.error) return null;
  return { clock: mapClock(clock.data), leaderboard: mapLeaderboard(board.data), announcements: mapAnnouncements(ann.data) };
}

export type AdminCtfChallengesPage = { clock: CtfClock; rows: AdminChallengeRow[] };

export async function fetchAdminCtfChallenges(supabase: Db): Promise<AdminCtfChallengesPage | null> {
  const [clock, list] = await Promise.all([supabase.rpc("ctf_get_state"), supabase.rpc("admin_ctf_list_challenges")]);
  if (clock.error || list.error) return null;
  return {
    clock: mapClock(clock.data),
    rows: arr(list.data).map(
      (c): AdminChallengeRow => ({
        id: str(c.id),
        title: str(c.title),
        category: str(c.category) as CtfCategory,
        difficulty: str(c.difficulty) as CtfDifficulty,
        points: int(c.points),
        kind: str(c.kind) as CtfKind,
        status: str(c.status) as CtfStatus,
        unlockMode: str(c.unlock_mode) === "phase" ? "phase" : "open",
        phaseId: intOrNull(c.phase_id),
        phaseName: strOrNull(c.phase_name),
        flags: int(c.flags),
        hints: int(c.hints),
        solves: int(c.solves),
        attempts: int(c.attempts),
      }),
    ),
  };
}

export async function fetchAdminCtfChallenge(supabase: Db, id: string): Promise<AdminChallengeDetail | null> {
  const { data, error } = await supabase.rpc("admin_ctf_get_challenge", { p_id: id });
  if (error) return null;
  const o = obj(data);
  return {
    id: str(o.id),
    title: str(o.title),
    category: str(o.category) as CtfCategory,
    difficulty: str(o.difficulty) as CtfDifficulty,
    points: int(o.points),
    description: str(o.description),
    instructions: str(o.instructions),
    kind: str(o.kind) as CtfKind,
    options: mapOptions(o.config),
    attachments: mapAttachments(o.attachments),
    phaseId: intOrNull(o.phase_id),
    position: int(o.position),
    unlockMode: str(o.unlock_mode) === "phase" ? "phase" : "open",
    status: str(o.status) as CtfStatus,
    flags: Array.isArray(o.flags) ? o.flags.map(String) : [],
    hints: arr(o.hints).map((h) => ({ level: int(h.level), body: str(h.body), cost: int(h.cost), unlocks: int(h.unlocks) })),
    solves: int(o.solves),
  };
}

export type AdminCtfMonitor = { leaderboard: LeaderRow[]; submissions: AdminSubmissionRow[] };

export async function fetchAdminCtfMonitor(supabase: Db): Promise<AdminCtfMonitor | null> {
  const [board, subs] = await Promise.all([supabase.rpc("ctf_leaderboard"), supabase.rpc("admin_ctf_submissions", { p_limit: 300 })]);
  if (board.error || subs.error) return null;
  return {
    leaderboard: mapLeaderboard(board.data),
    submissions: arr(subs.data).map((s) => ({
      id: int(s.id),
      teamId: str(s.team_id),
      team: str(s.team),
      challengeId: str(s.challenge_id),
      challenge: str(s.challenge),
      answer: str(s.answer),
      isCorrect: bool(s.is_correct),
      createdAt: str(s.created_at),
    })),
  };
}

export type AdminCtfResultsPage = { clock: CtfClock; results: AdminResults };

export async function fetchAdminCtfResults(supabase: Db): Promise<AdminCtfResultsPage | null> {
  const [clock, res] = await Promise.all([supabase.rpc("ctf_get_state"), supabase.rpc("admin_ctf_results")]);
  if (clock.error || res.error) return null;
  const o = obj(res.data);
  return {
    clock: mapClock(clock.data),
    results: {
      leaderboard: arr(o.leaderboard).map((r) => ({
        rank: int(r.rank),
        teamId: str(r.team_id),
        name: str(r.name),
        score: int(r.score),
        solved: int(r.solved),
        lastAt: strOrNull(r.last_at),
      })),
      solves: arr(o.solves).map((s) => ({
        teamId: str(s.team_id),
        team: str(s.team),
        challengeId: str(s.challenge_id),
        challenge: str(s.challenge),
        pointsAwarded: int(s.points_awarded),
        hintPenalty: int(s.hint_penalty),
        solvedAt: str(s.solved_at),
      })),
      adjustments: arr(o.adjustments).map((a) => ({
        id: int(a.id),
        teamId: str(a.team_id),
        team: str(a.team),
        delta: int(a.delta),
        reason: str(a.reason),
        createdAt: str(a.created_at),
      })),
    },
  };
}
