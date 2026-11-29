"use client";

import { Clock, Pause } from "lucide-react";
import { useEffect, useState } from "react";
import { StatusPill } from "@/components/ui/chip";
import { formatClock, livePhaseRemaining, liveRemaining, STATE_LABEL, type CtfClock } from "@/lib/ctf/view";

/** Detik sejak `sinceMs` (cap waktu data diterima), diperbarui tiap detik. Sebelum detak pertama dianggap 0. */
export function useSecondsSince(sinceMs: number): number {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now === null ? 0 : Math.max(0, (now - sinceMs) / 1000);
}

/**
 * Hitung mundur kompetisi. Jam resmi ada di server (`ctf_get_state`); layar hanya menghitung mundur di antara dua
 * polling dan membeku saat dijeda, belum mulai, atau selesai.
 */
export function CtfTimer({ clock, receivedAt, compact = false }: { clock: CtfClock; receivedAt: number; compact?: boolean }) {
  const since = useSecondsSince(receivedAt);
  const remaining = liveRemaining(clock, since);
  const phaseLeft = livePhaseRemaining(clock, since);
  const live = clock.state === "open";

  return (
    <div className="flex flex-col gap-2" role="timer" aria-label="Sisa waktu kompetisi">
      <div className="flex items-center gap-2">
        {clock.state === "paused" ? <Pause className="text-accent-text size-5" aria-hidden /> : <Clock className="text-brand-text size-5" aria-hidden />}
        <StatusPill tone={live ? "ok" : "bad"}>{STATE_LABEL[clock.state]}</StatusPill>
      </div>
      <p className="text-ink-muted font-mono text-[13px] font-semibold tracking-[0.12em] uppercase">
        {clock.state === "setup" ? "Durasi" : "T-minus"}
      </p>
      <p className={compact ? "text-ink tnum font-mono text-[34px] leading-none font-bold tracking-tight" : "text-ink tnum font-mono text-[48px] leading-none font-bold tracking-tight"}>
        {clock.state === "setup" ? formatClock(clock.totalSec) : formatClock(remaining)}
      </p>
      <p className={compact ? "text-ink-muted text-sm" : "text-ink-muted text-base"}>
        {clock.state === "setup"
          ? "Timer mulai setelah briefing dan semua tim siap."
          : clock.state === "finished"
            ? "Waktu kompetisi sudah habis."
            : clock.state === "paused"
              ? "Timer berhenti sementara. Pengiriman flag ditutup."
              : clock.phase
                ? `Fase ${clock.phase.name}${phaseLeft !== null ? ` · ${formatClock(phaseLeft)} lagi` : ""}`
                : "Sisa waktu"}
      </p>
    </div>
  );
}
