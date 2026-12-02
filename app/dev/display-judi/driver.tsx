"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { qk } from "@/lib/query/keys";
import type { JudiDisplay } from "@/lib/judi/view";

/**
 * Hanya pengembangan: meniru penjaga menekan Acak. Tiap `everyMs` data layar diganti dengan kocokan berikutnya; tiap kocokan ketiga
 * berganti ke RONDE BARU yang langsung `shuffleSeq = 1` (kasus yang dulu tidak memutar animasi).
 */
export function ShuffleDriver({ base, everyMs = 6000 }: { base: JudiDisplay; everyMs?: number }) {
  const qc = useQueryClient();
  useEffect(() => {
    let n = 0;
    const id = window.setInterval(() => {
      n += 1;
      const newRound = n % 3 === 0;
      qc.setQueryData<JudiDisplay>(qk.judi.display, {
        ...base,
        roundId: newRound ? `preview-round-${n}` : base.roundId,
        shuffleSeq: newRound ? 1 : base.shuffleSeq + n,
      });
    }, everyMs);
    return () => window.clearInterval(id);
  }, [qc, base, everyMs]);
  return null;
}
