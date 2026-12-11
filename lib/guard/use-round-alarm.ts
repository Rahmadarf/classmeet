"use client";

import { useEffect, useRef } from "react";
import { ackAlarm } from "@/app/guard/push-actions";
import { beepOnce, isRinging, startRing, stopRing, unlockAudio } from "@/lib/guard/alarm-audio";
import { shouldPrewarn, shouldStartRing, shouldStopRing, wantsWakeLock } from "@/lib/rally/alarm";
import type { RallyPhase } from "@/lib/rally/round";

type WakeLockSentinelLike = { release: () => Promise<void> };

/**
 * Alarm timer pos di halaman guard (docs/25-pos-rounds.md §7): TANPA tampilan, hanya bunyi, getar, dan penjaga layar.
 *  - Dering berulang saat waktu habis terjadi selagi halaman terlihat; berhenti bila guard menyentuh layar di mana saja, juara pertama ditetapkan, fase
 *    berganti, atau 60 detik berlalu. Sentuhan juga mengabari server (`pos_round_ack_alarm`) supaya push berulang ke HP berhenti.
 *  - Halaman dibuka/terlihat lagi sesudah waktu habis, atau notifikasi diketuk (pesan `alarm-ack` dari service worker): juga mengabari server.
 *  - Bunyi pendek peringatan awal di sisa 1 menit (ronde >= 3 menit).
 *  - Wake Lock menjaga layar menyala selama ronde berjalan dan sampai juara pertama ditetapkan.
 */
export function useRoundAlarm(opts: {
  phase: RallyPhase;
  roundId: string | null;
  hasTimer: boolean;
  remainingMs: number | null;
  durationSec: number | null;
  placed: number;
}) {
  const { phase, roundId, hasTimer, remainingMs, durationSec, placed } = opts;
  const prevPhase = useRef<RallyPhase | null>(null);
  const ringedRound = useRef<string | null>(null);
  const warnedRound = useRef<string | null>(null);
  const ackedRound = useRef<string | null>(null);
  const latest = useRef({ phase, roundId });
  useEffect(() => {
    latest.current = { phase, roundId };
  }, [phase, roundId]);

  /** Kabari server sekali per ronde (diulang bila server menolak karena jam masih sedikit lebih awal). */
  const ack = useRef((tries = 0) => {
    const { phase: ph, roundId: id } = latest.current;
    if (!id || ph !== "judging" || ackedRound.current === id) return;
    void ackAlarm()
      .then((res) => {
        if (res.ok && res.data) ackedRound.current = id;
        else if (tries < 3) window.setTimeout(() => ack.current(tries + 1), 2000);
      })
      .catch(() => {
        if (tries < 3) window.setTimeout(() => ack.current(tries + 1), 2000);
      });
  });

  // Sentuhan di mana saja: buka audio; bila sedang berdering, hentikan dan kabari server.
  useEffect(() => {
    const onTouch = () => {
      unlockAudio();
      if (isRinging()) {
        stopRing();
        ack.current();
      }
    };
    const events = ["pointerdown", "touchstart", "keydown"] as const;
    events.forEach((e) => document.addEventListener(e, onTouch, { passive: true }));
    return () => events.forEach((e) => document.removeEventListener(e, onTouch));
  }, []);

  // Waktu habis: mulai berdering; juara pertama / ganti fase: berhenti.
  useEffect(() => {
    const visible = typeof document === "undefined" || document.visibilityState === "visible";
    if (shouldStartRing({ prev: prevPhase.current, phase, hasTimer, visible, roundId, ringedRound: ringedRound.current })) {
      ringedRound.current = roundId;
      startRing();
    }
    if (shouldStopRing({ phase, placed }) && isRinging()) stopRing();
    prevPhase.current = phase;
  }, [phase, hasTimer, roundId, placed]);

  // Peringatan awal.
  useEffect(() => {
    if (shouldPrewarn({ remainingMs, durationSec, roundId, warnedRound: warnedRound.current })) {
      warnedRound.current = roundId;
      beepOnce();
    }
  }, [remainingMs, durationSec, roundId]);

  // Halaman terlihat lagi sesudah waktu habis dan pesan dari service worker.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") ack.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    const onMessage = (e: MessageEvent) => {
      const type = (e.data as { type?: string } | null)?.type;
      if (type === "alarm-ack") ack.current();
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    if (document.visibilityState === "visible") ack.current();
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker?.removeEventListener("message", onMessage);
    };
  }, [phase, roundId]);

  // Jaga layar tetap menyala.
  const wantLock = wantsWakeLock({ phase, placed });
  useEffect(() => {
    if (!wantLock || !("wakeLock" in navigator)) return;
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        const s = await (navigator as Navigator & { wakeLock: { request: (t: "screen") => Promise<WakeLockSentinelLike> } }).wakeLock.request("screen");
        if (cancelled) void s.release();
        else sentinel = s;
      } catch {
        /* ditolak (mis. daya rendah): tidak apa-apa */
      }
    };
    void acquire();
    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release();
    };
  }, [wantLock]);

  // Bersihkan dering saat komponen dilepas.
  useEffect(() => () => stopRing(), []);
}
