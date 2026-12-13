import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import {
  DEFAULT_STEPS,
  MODE_KEYS,
  type EventKind,
  type IntegrityMode,
  type IntegrityState,
  type ReportOutcome,
} from "./integrity";
import {
  DEFAULT_HOST,
  DEFAULT_START_DIR,
  DEFAULT_USER,
  type AdminTerminal,
  type TerminalConfig,
} from "./terminal";
import {
  DEFAULT_SCORING,
  type ActivityItem,
  type AdminChallengeDetail,
  type AdminChallengeRow,
  type AdminResults,
  type AdminSubmissionRow,
  type AdminTerminalLogRow,
  type Announcement,
  type Attachment,
  type ChallengeDetail,
  type ChallengeItem,
  type ChallengeState,
  type CtfCategory,
  type CtfClock,
  type CtfDifficulty,
  type CtfKind,
  type CtfState,
  type CtfStatus,
  type HintView,
  type LeaderRow,
  type LockReason,
  type Prerequisite,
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
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

const mapPrereqs = (v: unknown): Prerequisite[] =>
  arr(v).map((r) => ({ id: str(r.id), title: str(r.title), solved: bool(r.solved) }));
const mapLockReason = (v: unknown): LockReason | null =>
  v === "phase" || v === "chain" || v === "both" ? v : null;

export function mapClock(j: Json): CtfClock {
  const o = obj(j);
  const phase = o.phase ? obj(o.phase) : null;
  const me = o.me ? obj(o.me) : null;
  const scoring = o.scoring ? obj(o.scoring) : null;
  return {
    state: str(o.state) as CtfState,
    rawState: str(o.raw_state) as CtfState,
    startedAt: strOrNull(o.started_at),
    elapsedSec: int(o.elapsed_sec),
    totalSec: int(o.total_sec),
    remainingSec: int(o.remaining_sec),
    serverNowMs: int(o.server_now_ms),
    phase: phase
      ? {
          id: int(phase.id),
          name: str(phase.name),
          hintsFree: bool(phase.hints_free),
          endsInSec: int(phase.ends_in_sec),
        }
      : null,
    phases: arr(o.phases).map((p) => ({
      id: int(p.id),
      name: str(p.name),
      durationMin: int(p.duration_min),
      hintsFree: bool(p.hints_free),
      startsSec: int(p.starts_sec),
    })),
    me: me ? { rank: int(me.rank), score: int(me.score), solved: int(me.solved) } : null,
    frozen: bool(o.frozen),
    frozenAt: strOrNull(o.frozen_at),
    scoring: scoring
      ? {
          decayPct: int(scoring.decay_pct),
          floorPct: int(scoring.floor_pct),
          firstBloodPct: int(scoring.first_blood_pct),
        }
      : DEFAULT_SCORING,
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
    lockReason: mapLockReason(o.lock_reason),
    solvedAt: strOrNull(o.solved_at),
    pointsAwarded: intOrNull(o.points_awarded),
    solveCount: int(o.solve_count),
    pointsNow: o.points_now === undefined ? int(o.points) : int(o.points_now),
    requires: mapPrereqs(o.requires),
    hintsTotal: int(o.hints_total),
    hintsUnlocked: int(o.hints_unlocked),
  };
}

const mapAttachments = (v: unknown): Attachment[] =>
  arr(v).map((a) => ({ url: str(a.url), label: str(a.label) }));
const mapOptions = (config: unknown): string[] => {
  const o = obj(config).options;
  return Array.isArray(o) ? o.map(String) : [];
};

export function mapTerminalConfig(config: unknown): TerminalConfig | null {
  const t = obj(obj(config).terminal);
  if (Object.keys(t).length === 0) return null;
  return {
    intro: str(t.intro),
    startDir: str(t.start_dir) || DEFAULT_START_DIR,
    user: str(t.user) || DEFAULT_USER,
    host: str(t.host) || DEFAULT_HOST,
    allowed: strList(t.allowed),
    cue: arr(t.cue).map((c) => ({ cmd: str(c.cmd), desc: str(c.desc) })),
  };
}

export function mapAdminTerminal(v: unknown): AdminTerminal | null {
  const t = obj(v);
  if (Object.keys(t).length === 0) return null;
  return {
    intro: str(t.intro),
    startDir: str(t.start_dir) || DEFAULT_START_DIR,
    user: str(t.user) || DEFAULT_USER,
    host: str(t.host) || DEFAULT_HOST,
    allowed: strList(t.allowed),
    files: arr(t.files).map((f) => ({ path: str(f.path), isDir: bool(f.is_dir), content: str(f.content) })),
    scripts: arr(t.scripts).map((s) => ({ line: str(s.line), output: str(s.output), cue: str(s.cue) })),
  };
}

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
    terminal: str(o.kind) === "terminal" ? mapTerminalConfig(o.config) : null,
    attachments: mapAttachments(o.attachments),
    solved: bool(o.solved),
    pointsAwarded: intOrNull(o.points_awarded),
    solvedAt: strOrNull(o.solved_at),
    solveRank: intOrNull(o.solve_rank),
    bonusPoints: int(o.bonus_points),
    solveCount: int(o.solve_count),
    pointsNow: o.points_now === undefined ? int(o.points) : int(o.points_now),
    requires: mapPrereqs(o.requires),
    unlocks: arr(o.unlocks).map((u) => ({ id: str(u.id), title: str(u.title) })),
    attempts: int(o.attempts),
    hints: arr(o.hints).map((h): HintView => ({
      level: int(h.level),
      cost: int(h.cost),
      unlocked: bool(h.unlocked),
      costPaid: intOrNull(h.cost_paid),
      body: strOrNull(h.body),
    })),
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

export function mapActivity(j: Json): ActivityItem[] {
  return arr(j).map((a) => ({
    key: str(a.key),
    teamId: str(a.team_id),
    team: str(a.team),
    challengeId: str(a.challenge_id),
    challenge: str(a.challenge),
    pointsAwarded: int(a.points_awarded),
    bonusPoints: int(a.bonus_points),
    solveRank: intOrNull(a.solve_rank),
    firstBlood: bool(a.first_blood),
    solvedAt: str(a.solved_at),
  }));
}

/** Data dashboard tim: jam, daftar challenge, peringkat, pengumuman. */
export type CtfHomeData = {
  clock: CtfClock;
  challenges: ChallengeItem[];
  leaderboard: LeaderRow[];
  announcements: Announcement[];
  /** Solve terbaru semua tim (feed). */
  activity: ActivityItem[];
};

export async function fetchCtfHome(supabase: Db): Promise<CtfHomeData | null> {
  const [clock, list, board, ann, act] = await Promise.all([
    supabase.rpc("ctf_get_state"),
    supabase.rpc("ctf_list_challenges"),
    supabase.rpc("ctf_leaderboard"),
    supabase.rpc("ctf_list_announcements", { p_limit: 10 }),
    supabase.rpc("ctf_activity", { p_limit: 12 }),
  ]);
  if (clock.error || list.error || board.error || ann.error || act.error) return null;
  return {
    clock: mapClock(clock.data),
    challenges: arr(list.data).map(mapChallengeItem),
    leaderboard: mapLeaderboard(board.data),
    announcements: mapAnnouncements(ann.data),
    activity: mapActivity(act.data),
  };
}

/** Layar publik `/display/ctf` (peran display): jam, papan skor penuh, feed, dan pengumuman terbaru. */
export type CtfDisplayData = {
  clock: CtfClock;
  leaderboard: LeaderRow[];
  activity: ActivityItem[];
  announcements: Announcement[];
};

export async function fetchCtfDisplay(supabase: Db): Promise<CtfDisplayData | null> {
  const [clock, board, act, ann] = await Promise.all([
    supabase.rpc("ctf_get_state"),
    supabase.rpc("ctf_leaderboard"),
    supabase.rpc("ctf_activity", { p_limit: 12 }),
    supabase.rpc("ctf_list_announcements", { p_limit: 3 }),
  ]);
  if (clock.error || board.error || act.error || ann.error) return null;
  return {
    clock: mapClock(clock.data),
    leaderboard: mapLeaderboard(board.data),
    activity: mapActivity(act.data),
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

export type AdminCtfOverview = {
  clock: CtfClock;
  leaderboard: LeaderRow[];
  announcements: Announcement[];
  activity: ActivityItem[];
};

export async function fetchAdminCtfOverview(supabase: Db): Promise<AdminCtfOverview | null> {
  const [clock, board, ann, act] = await Promise.all([
    supabase.rpc("ctf_get_state"),
    supabase.rpc("ctf_leaderboard"),
    supabase.rpc("ctf_list_announcements", { p_limit: 20 }),
    supabase.rpc("ctf_activity", { p_limit: 15 }),
  ]);
  if (clock.error || board.error || ann.error || act.error) return null;
  return {
    clock: mapClock(clock.data),
    leaderboard: mapLeaderboard(board.data),
    announcements: mapAnnouncements(ann.data),
    activity: mapActivity(act.data),
  };
}

export type AdminCtfChallengesPage = { clock: CtfClock; rows: AdminChallengeRow[] };

export async function fetchAdminCtfChallenges(supabase: Db): Promise<AdminCtfChallengesPage | null> {
  const [clock, list] = await Promise.all([
    supabase.rpc("ctf_get_state"),
    supabase.rpc("admin_ctf_list_challenges"),
  ]);
  if (clock.error || list.error) return null;
  return {
    clock: mapClock(clock.data),
    rows: arr(list.data).map((c): AdminChallengeRow => ({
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
      pointsNow: c.points_now === undefined ? int(c.points) : int(c.points_now),
      requires: strList(c.requires),
      flags: int(c.flags),
      hints: int(c.hints),
      solves: int(c.solves),
      attempts: int(c.attempts),
    })),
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
    hints: arr(o.hints).map((h) => ({
      level: int(h.level),
      body: str(h.body),
      cost: int(h.cost),
      unlocks: int(h.unlocks),
    })),
    requires: strList(o.requires),
    terminal: str(o.kind) === "terminal" ? mapAdminTerminal(o.terminal) : null,
    solves: int(o.solves),
    pointsNow: o.points_now === undefined ? int(o.points) : int(o.points_now),
  };
}

export type AdminCtfMonitor = {
  leaderboard: LeaderRow[];
  submissions: AdminSubmissionRow[];
  terminalLog: AdminTerminalLogRow[];
};

export function mapTerminalLog(j: Json): AdminTerminalLogRow[] {
  return arr(j).map((l) => ({
    id: int(l.id),
    teamId: str(l.team_id),
    team: str(l.team),
    challengeId: str(l.challenge_id),
    challenge: str(l.challenge),
    line: str(l.line),
    ok: bool(l.ok),
    createdAt: str(l.created_at),
  }));
}

export async function fetchAdminCtfMonitor(supabase: Db): Promise<AdminCtfMonitor | null> {
  const [board, subs, term] = await Promise.all([
    supabase.rpc("ctf_leaderboard"),
    supabase.rpc("admin_ctf_submissions", { p_limit: 300 }),
    supabase.rpc("admin_ctf_terminal_log", { p_limit: 100 }),
  ]);
  if (board.error || subs.error || term.error) return null;
  return {
    terminalLog: mapTerminalLog(term.data),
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
        solveRank: intOrNull(s.solve_rank),
        bonusPoints: int(s.bonus_points),
        baseAwarded: intOrNull(s.base_awarded),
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

// ---------- integritas peserta (scripts/sql/ctf-integrity.sql) ----------
const mapMode = (v: unknown): IntegrityMode =>
  MODE_KEYS.includes(v as IntegrityMode) ? (v as IntegrityMode) : "off";
const mapSteps = (v: unknown): number[] => {
  const a = Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  return a.length > 0 ? a : [...DEFAULT_STEPS];
};

/** Keadaan integritas tim (dari ctf_integrity_get atau ctf_heartbeat). */
export function mapIntegrity(j: Json): IntegrityState {
  const o = obj(j);
  return {
    mode: mapMode(o.mode),
    steps: mapSteps(o.steps),
    state: str(o.state) as CtfState,
    violations: int(o.violations),
    nextPenalty: int(o.next_penalty),
    deducted: int(o.deducted),
  };
}

export function mapReportOutcome(j: Json): ReportOutcome {
  const o = obj(j);
  return {
    recorded: bool(o.recorded),
    counted: bool(o.counted),
    merged: bool(o.merged),
    n: intOrNull(o.n),
    penalty: int(o.penalty),
    violations: int(o.violations),
    nextPenalty: int(o.next_penalty),
  };
}

export async function fetchCtfIntegrity(supabase: Db): Promise<IntegrityState | null> {
  const { data, error } = await supabase.rpc("ctf_integrity_get");
  return error ? null : mapIntegrity(data);
}

export type AdminIntegrityTeam = {
  teamId: string;
  team: string;
  violations: number;
  deducted: number;
  events: number;
  lastSeen: string | null;
  lastEventAt: string | null;
};
export type AdminIntegrityEvent = {
  id: number;
  teamId: string;
  team: string;
  kind: EventKind;
  n: number | null;
  penalty: number;
  merged: boolean;
  durationMs: number | null;
  voidedAt: string | null;
  voidReason: string | null;
  createdAt: string;
};
export type AdminIntegrity = {
  mode: IntegrityMode;
  steps: number[];
  state: CtfState;
  teams: AdminIntegrityTeam[];
  events: AdminIntegrityEvent[];
};

export async function fetchAdminCtfIntegrity(supabase: Db): Promise<AdminIntegrity | null> {
  const { data, error } = await supabase.rpc("admin_ctf_integrity");
  if (error) return null;
  const o = obj(data);
  return {
    mode: mapMode(o.mode),
    steps: mapSteps(o.steps),
    state: str(o.state) as CtfState,
    teams: arr(o.teams).map((t) => ({
      teamId: str(t.team_id),
      team: str(t.team),
      violations: int(t.violations),
      deducted: int(t.deducted),
      events: int(t.events),
      lastSeen: strOrNull(t.last_seen),
      lastEventAt: strOrNull(t.last_event_at),
    })),
    events: arr(o.events).map((e) => ({
      id: int(e.id),
      teamId: str(e.team_id),
      team: str(e.team),
      kind: str(e.kind) as EventKind,
      n: intOrNull(e.n),
      penalty: int(e.penalty),
      merged: bool(e.merged),
      durationMs: intOrNull(e.duration_ms),
      voidedAt: strOrNull(e.voided_at),
      voidReason: strOrNull(e.void_reason),
      createdAt: str(e.created_at),
    })),
  };
}
