import type { RallyPhase } from "./round";

/**
 * Aturan alarm timer pos di sisi halaman (murni, teruji). Alarm HANYA berdering di halaman saat waktu habis terjadi ketika halaman terlihat; saat HP terkunci
 * atau browser di latar, push dari server yang berbunyi (lib/push, scripts/sql/pos-alarm.sql).
 */
/** Lama dering maksimal sebelum berhenti sendiri (ms) dan jeda antar dering (ms). */
export const RING_MAX_MS = 60_000;
export const RING_PERIOD_MS = 1200;
/** Peringatan awal (bunyi pendek) di sisa waktu ini, hanya untuk ronde berdurasi minimal `PREWARN_MIN_SEC`. */
export const PREWARN_MS = 60_000;
export const PREWARN_MIN_SEC = 180;

/** Mulai berdering: fase berpindah dari berjalan ke penentuan juara (waktu habis) pada ronde bertimer, halaman terlihat, dan ronde ini belum berdering. */
export function shouldStartRing(a: {
  prev: RallyPhase | null;
  phase: RallyPhase;
  hasTimer: boolean;
  visible: boolean;
  roundId: string | null;
  ringedRound: string | null;
}): boolean {
  return (
    a.prev === "running" && a.phase === "judging" && a.hasTimer && a.visible && a.roundId !== null && a.ringedRound !== a.roundId
  );
}

/** Berhenti berdering: fase bukan lagi penentuan juara, atau juara pertama sudah ditetapkan. */
export function shouldStopRing(a: { phase: RallyPhase; placed: number }): boolean {
  return a.phase !== "judging" || a.placed > 0;
}

/** Bunyi peringatan awal sekali per ronde: sisa 1 menit, ronde cukup panjang, belum berbunyi. */
export function shouldPrewarn(a: {
  remainingMs: number | null;
  durationSec: number | null;
  roundId: string | null;
  warnedRound: string | null;
}): boolean {
  return (
    a.remainingMs !== null &&
    a.remainingMs > 0 &&
    a.remainingMs <= PREWARN_MS &&
    a.durationSec !== null &&
    a.durationSec >= PREWARN_MIN_SEC &&
    a.roundId !== null &&
    a.warnedRound !== a.roundId
  );
}

/** Layar dijaga tetap menyala selama ronde berjalan dan sampai juara pertama ditetapkan. */
export function wantsWakeLock(a: { phase: RallyPhase; placed: number }): boolean {
  return a.phase === "running" || (a.phase === "judging" && a.placed === 0);
}
